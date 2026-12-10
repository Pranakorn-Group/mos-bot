// Builds the "เรทตัวแทน" price list from Seluna Reseller API products.
// Pure functions only, so they can be unit tested without Discord.

// Discord Components V2 allows 4000 characters of text per message.
const MAX_TEXT_PER_MESSAGE = 3800;

function formatBaht(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) {
    return "-";
  }
  return Number.isInteger(amount) ? `${amount}฿` : `${amount.toFixed(2)}฿`;
}

function cleanName(name) {
  return String(name || "")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/[*_`~|]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function productBlock(product) {
  const title = cleanName(product.name).toUpperCase();
  const lines = [`**˚₊‧〔 ${title} 〕‧₊˚**`];
  const options = product.variants?.options || [];

  if (options.length) {
    for (const option of options) {
      const soldOut = option.stock === 0 ? " ʚ หมด ɞ" : "";
      lines.push(`• ${cleanName(option.name)}〔 ${formatBaht(option.price)} 〕${soldOut}`);
    }
  } else {
    const soldOut = product.inStock === false ? " ʚ หมด ɞ" : "";
    lines.push(`• ราคาตัวแทน〔 ${formatBaht(product.price)} 〕${soldOut}`);
  }

  return lines.join("\n");
}

function buildRateCardTexts(products, { updatedAt = new Date(), shopUrl } = {}) {
  const list = [...products]
    .filter((product) => product && product.name)
    .sort((a, b) => {
      const categoryA = cleanName(a.category?.name);
      const categoryB = cleanName(b.category?.name);
      return categoryA.localeCompare(categoryB, "th") || cleanName(a.name).localeCompare(cleanName(b.name), "th");
    });

  const header = [
    "## 🔐 เรทราคาสำหรับตัวแทนจำหน่าย",
    "สำหรับตัวแทนที่รับสินค้าไปขายต่อสู่ลูกค้าเท่านั้น • สอบถามแอดมินก่อนสั่งซื้อทุกครั้ง"
  ].join("\n");
  const footer = [
    "สินค้าที่ไม่มีในเรทตัวแทน รับไปขายต่อได้ในราคาปกติ หรือสอบถามแอดมินเพื่อเสนอราคาตัวแทน",
    `-# อัปเดตอัตโนมัติจากระบบหลังร้าน <t:${Math.floor(updatedAt.getTime() / 1000)}:f>` +
      (shopUrl ? ` • ${shopUrl}` : "")
  ].join("\n");

  if (!list.length) {
    return [`${header}\n\nยังไม่มีสินค้าที่เปิดขายให้ตัวแทนในระบบหลังร้าน\n\n${footer}`];
  }

  const pages = [];
  let current = header;
  for (const product of list) {
    const block = productBlock(product).slice(0, MAX_TEXT_PER_MESSAGE);
    if (current.length + block.length + 2 > MAX_TEXT_PER_MESSAGE) {
      pages.push(current);
      current = block;
    } else {
      current += `\n\n${block}`;
    }
  }

  if (current.length + footer.length + 2 > MAX_TEXT_PER_MESSAGE) {
    pages.push(current);
    current = footer;
  } else {
    current += `\n\n${footer}`;
  }
  pages.push(current);

  return pages;
}

module.exports = {
  MAX_TEXT_PER_MESSAGE,
  buildRateCardTexts,
  formatBaht
};
