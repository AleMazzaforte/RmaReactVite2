import jsPDF from "jspdf";

// Tipos necesarios (los mismos que en Api.tsx)
interface OrderItem {
  sku: string;
  quantity: number;
  description: string;
}

interface Order {
  numeroOperacion: string;
  shipping_id?: string;
  buyer_nickname: string;
  seller_nickname: string;
  date_created: string;
  etiqueta_impresa: boolean;
  tipo_envio: string;
  items: OrderItem[];
  buyer_full_name?: string;
}

// ✅ Mapeo visual para tipo_envio (copiado)
const getTipoEnvioLabel = (tipo: string): string => {
  const labels: Record<string, string> = {
    full: "Envío Full",
    mercado_envios: "Mercado Envíos",
    flex: "Flex",
    vendedor: "Vendedor",
    retiro_local: "Retiro en local",
    cancelada: "❌ Cancelada",
    desconocido: "Desconocido"
  };
  return labels[tipo] || tipo;
};

// 🔸 Generador 1: PDF para envíos (formato tarjeta)
// 🔸 Generador 1: PDF para envíos (formato tarjeta) - OPTIMIZADO PARA 4 POR PÁGINA
export const generateEnviosPDF = (orders: Order[], selectedOrders: Set<string>) => {
  const selectedOrdersList = orders.filter((o) => selectedOrders.has(o.numeroOperacion));

  if (selectedOrdersList.length === 0) {
    alert("Por favor, selecciona al menos una orden.");
    return;
  }

  const doc = new jsPDF("p", "mm", "a4");
  const margin = 10;
  const pageWidth = 210;
  const cardWidth = pageWidth - 2 * margin;
  const pageHeight = 297;
  const maxContentHeight = pageHeight - (2 * margin); // 277 mm disponibles
  let yPos = margin;

  const controllers = ["Javi", "Ro", "Lu", "Rodri"];
  const checkboxSize = 3.5;
  const checkboxSpacing = 15;
  const spacingBetweenCards = 9; // ✅ 9 mm entre orden y orden

  // Función para calcular el alto de una orden según cantidad de items
  const getOrderHeight = (itemsCount: number): number => {
    if (itemsCount === 1) return 53; // 5.3 cm
    if (itemsCount === 3) return 64; // 6.4 cm
    if (itemsCount === 4) return 69; // 6.9 cm
    if (itemsCount === 2) return 58; // Estimado para 2 items (interpolado)
    // Para 5+ items, calculamos base + incremento
    return 53 + (itemsCount - 1) * 5; 
  };

  selectedOrdersList.forEach((order, index) => {
    // ✅ CAMBIO: Nueva página cada 4 órdenes en lugar de 3
    if (index > 0 && index % 4 === 0) {
      doc.addPage();
      yPos = margin;
    }

    const orderHeight = getOrderHeight(order.items.length);
    const startY = yPos;

    // Verificar si hay espacio suficiente en la página actual
    if (yPos + orderHeight + spacingBetweenCards > maxContentHeight && index % 4 !== 0) {
      doc.addPage();
      yPos = margin;
    }

    doc.setFontSize(12);
    doc.setFont("helvetica", "bold");
    doc.text(`Orden #${order.numeroOperacion}`, margin + 5, yPos + 10);

    const tipoEnvioLabel = getTipoEnvioLabel(order.tipo_envio);
    doc.setFont("helvetica", "normal");
    doc.text(`Tipo: ${tipoEnvioLabel}`, margin + 76, yPos + 10);

    const badgeText = order.etiqueta_impresa
      ? "Etiqueta generada"
      : "Sin etiqueta";
    const badgeWidth = doc.getTextWidth(badgeText) + 6;
    const badgeX = margin + cardWidth - badgeWidth - 3;
    const badgeY = yPos + 6;
    doc.setFillColor(
      order.etiqueta_impresa ? 220 : 255,
      order.etiqueta_impresa ? 255 : 255,
      220
    );
    doc.rect(badgeX, badgeY, badgeWidth, 8, "F");
    doc.setTextColor(0);
    doc.setFontSize(10);
    doc.text(badgeText, badgeX + 3, badgeY + 5);

    let currentY = yPos + 18;

    doc.setFontSize(10);
    doc.setFont("helvetica", "normal");
    doc.text(`Comprador: ${order.buyer_full_name} (${order.buyer_nickname})`, margin + 5, currentY);
    currentY += 6;
    doc.text(`Vendedor: ${order.seller_nickname}`, margin + 5, currentY);
    currentY += 6;
    const formattedDate = new Date(order.date_created).toLocaleString('es-AR', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    });
    doc.text(`Fecha: ${formattedDate}`, margin + 5, currentY);
    if (order.shipping_id) {
      doc.setFontSize(12);
      doc.setFont("helvetica", "bold"); 
      doc.text(`Envío: ${order.shipping_id}`, margin + 95, currentY);
    }
    currentY += 8;

    doc.setFont("helvetica", "bold");
    doc.setFontSize(12);
    order.items.forEach((item) => {
      doc.rect(margin + 5, currentY - 3, checkboxSize, checkboxSize);

      const skuPart = `${item.quantity} Un. — ${item.sku} — `;
      const maxDescLength = Math.max(0, 80 - skuPart.length);
      let descPart = item.description;
      if (descPart.length > maxDescLength) {
        descPart = descPart.substring(0, maxDescLength);
      }

      const fullLine = skuPart + descPart;
      doc.text(fullLine, margin + 11, currentY);
      currentY += 5;
    });

    currentY += 4;
    doc.setFont("helvetica", "normal");
    doc.text("Controló:", margin + 5, currentY);

    let ctrlX = margin + 25;
    controllers.forEach((name) => {
      doc.rect(ctrlX, currentY - 2, checkboxSize, checkboxSize);
      doc.text(name, ctrlX + checkboxSize + 2, currentY);
      ctrlX += checkboxSize + 2 + doc.getTextWidth(name) + checkboxSpacing;
    });

    // ✅ Usar el alto calculado dinámicamente
    const cardHeight = orderHeight;

    doc.setDrawColor(0, 0, 0);
    doc.rect(margin, startY, cardWidth, cardHeight);
    
    // ✅ Espacio de 9 mm entre tarjetas
    yPos = startY + cardHeight + spacingBetweenCards;
  });

  const pdfBlob = doc.output('blob');
  const pdfUrl = URL.createObjectURL(pdfBlob);
  window.open(pdfUrl, '_blank');
};