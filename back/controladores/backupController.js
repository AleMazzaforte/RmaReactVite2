// controllers/backupController.js
import { conn } from "../bd/bd.js";
import { tmpdir } from 'os';
import { join } from 'path';
import { createWriteStream, createReadStream } from 'fs';
import { unlink } from 'fs/promises';
import { finished } from 'stream';
import { promisify } from 'util';

const finishedAsync = promisify(finished);

// Función para obtener todas las tablas y sus dependencias
const getTablesInfo = async (connection) => {
  const [tables] = await connection.query(`
    SELECT TABLE_NAME 
    FROM INFORMATION_SCHEMA.TABLES 
    WHERE TABLE_SCHEMA = DATABASE() 
    AND TABLE_TYPE = 'BASE TABLE'
    ORDER BY TABLE_NAME
  `);

  const tableNames = tables.map(t => t.TABLE_NAME);

  const [foreignKeys] = await connection.query(`
    SELECT TABLE_NAME, REFERENCED_TABLE_NAME
    FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
    WHERE TABLE_SCHEMA = DATABASE()
    AND REFERENCED_TABLE_NAME IS NOT NULL
  `);

  const dependencies = new Map();
  foreignKeys.forEach(fk => {
    if (!dependencies.has(fk.TABLE_NAME)) {
      dependencies.set(fk.TABLE_NAME, new Set());
    }
    dependencies.get(fk.TABLE_NAME).add(fk.REFERENCED_TABLE_NAME);
  });

  const sortedTables = [];
  const visited = new Set();
  const tempMark = new Set();

  const visit = (tableName) => {
    if (tempMark.has(tableName)) {
      throw new Error('Ciclo detectado en dependencias de tablas');
    }
    if (!visited.has(tableName)) {
      tempMark.add(tableName);
      const deps = dependencies.get(tableName) || new Set();
      deps.forEach(dep => {
        if (tableNames.includes(dep)) {
          visit(dep);
        }
      });
      tempMark.delete(tableName);
      visited.add(tableName);
      sortedTables.push(tableName);
    }
  };

  tableNames.forEach(tableName => {
    if (!visited.has(tableName)) {
      visit(tableName);
    }
  });

  return sortedTables;
};

const getCreateTable = async (connection, tableName) => {
  const [result] = await connection.query(`SHOW CREATE TABLE \`${tableName}\``);
  return result[0]['Create Table'];
};

// Función de escape robusta para todos los tipos de datos
const escapeSqlValue = (val) => {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'number' || typeof val === 'bigint') return val.toString();
  if (typeof val === 'boolean') return val ? '1' : '0';
  if (val instanceof Date) return `'${val.toISOString().slice(0, 19).replace('T', ' ')}'`;
  if (Buffer.isBuffer(val)) {
    return `X'${val.toString('hex')}'`; // Manejo correcto de BLOBs/binarios
  }
  if (typeof val === 'object') {
    return `'${JSON.stringify(val).replace(/'/g, "''")}'`; // Manejo seguro de JSON
  }
  return `'${String(val).replace(/'/g, "''")}'`;
};

const backupController = {
  getBackup: async (req, res) => {
    let connection;
    let tempFile;

    try {
      connection = await conn.getConnection();
      const filename = `backup_${new Date().toISOString().split('T')[0]}.sql`;
      tempFile = join(tmpdir(), filename);
      const writeStream = createWriteStream(tempFile);

      // 1. Obtener nombre de la BD correctamente
      const [dbResult] = await connection.query('SELECT DATABASE() AS dbName');
      const dbName = dbResult[0].dbName;

      writeStream.write(`-- Backup generado el ${new Date().toISOString()}\n`);
      writeStream.write(`-- Base de datos: ${dbName}\n\n`);
      writeStream.write(`SET FOREIGN_KEY_CHECKS = 0;\n\n`);

      const tableNames = await getTablesInfo(connection);

      // 2. Escribir esquema de todas las tablas
      for (const tableName of tableNames) {
        const createTable = await getCreateTable(connection, tableName);
        writeStream.write(`${createTable};\n\n`);
      }

      // 3. Escribir datos usando CHUNKS (evita OOM y funciona con mysql2/promise)
      for (const tableName of tableNames) {
        const [columnsInfo] = await connection.query(`SHOW COLUMNS FROM \`${tableName}\``);
        const columns = columnsInfo.map(col => col.Field);
        
        if (columns.length === 0) continue;

        const chunkSize = 10000; // Procesar de 10,000 en 10,000 registros
        let offset = 0;
        let isFirstChunk = true;

        while (true) {
          const [rows] = await connection.query(
            `SELECT * FROM \`${tableName}\` LIMIT ${chunkSize} OFFSET ${offset}`
          );

          if (rows.length === 0) break;

          for (const row of rows) {
            const vals = columns.map(col => escapeSqlValue(row[col]));
            const rowStr = `(${vals.join(', ')})`;
            
            if (isFirstChunk) {
              writeStream.write(`-- Datos de la tabla: ${tableName}\n`);
              writeStream.write(`INSERT INTO \`${tableName}\` (\`${columns.join('`, `')}\`) VALUES\n    ${rowStr}`);
              isFirstChunk = false;
            } else {
              writeStream.write(`,\n    ${rowStr}`);
            }
          }

          if (rows.length < chunkSize) {
            break; // Ya no hay más registros
          }
          offset += chunkSize;
        }

        if (!isFirstChunk) {
          writeStream.write(`;\n\n`);
        }
      }

      writeStream.write(`SET FOREIGN_KEY_CHECKS = 1;\n`);
      writeStream.write(`-- Backup completado exitosamente\n`);
      writeStream.end();
      
      await finishedAsync(writeStream);

      // 4. Enviar archivo y programar su eliminación
      res.setHeader('Content-Type', 'application/sql');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      
      const fileStream = createReadStream(tempFile);
      
      const cleanup = async () => {
        try { await unlink(tempFile); } catch (e) { /* Ignorar si ya se borró */ }
      };

      fileStream.on('end', cleanup);
      res.on('close', cleanup);
      fileStream.on('error', async (err) => {
        console.error('Error leyendo archivo temporal:', err);
        await cleanup();
        if (!res.headersSent) {
          res.status(500).json({ error: 'Error al leer el archivo de backup' });
        }
      });

      fileStream.pipe(res);

    } catch (error) {
      console.error('Error en backup:', error);
      if (tempFile) {
        try { await unlink(tempFile); } catch (e) {}
      }
      if (!res.headersSent) {
        res.status(500).json({ error: 'Error al generar backup' });
      }
    } finally {
      if (connection) connection.release();
    }
  }
};

export default backupController;