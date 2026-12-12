export async function exportElementAsPng(element: HTMLElement, fileName: string): Promise<void> {
  const rect = element.getBoundingClientRect();
  const width = Math.ceil(rect.width);
  const height = Math.ceil(Math.max(rect.height, element.scrollHeight));
  if (!width || !height) throw new Error("Cannot export an empty element.");

  const clone = element.cloneNode(true) as HTMLElement;
  clone.querySelectorAll("[data-export-ignore='true']").forEach((node) => node.remove());
  clone.style.width = `${width}px`;
  clone.style.height = `${height}px`;
  clone.style.margin = "0";
  clone.style.transform = "none";

  const css = collectDocumentStyles();
  const background = getComputedStyle(element).backgroundColor || "#ffffff";
  // foreignObject content must be well-formed XML: no doctype, void elements closed, the stylesheet in CDATA.
  const body = new XMLSerializer().serializeToString(clone);
  const computed = getComputedStyle(element);
  const bodyTypography = `.export-root{font-family:${computed.fontFamily};color:${computed.color};-webkit-font-smoothing:antialiased;}`;
  const styles = `${css}\n*{box-sizing:border-box;}\n${bodyTypography}`.replace(/]]>/g, "]]]]><![CDATA[>");
  const xhtml = `<div xmlns="http://www.w3.org/1999/xhtml" class="export-root" style="width:${width}px;min-height:${height}px;background:${background};"><style><![CDATA[${styles}]]></style>${body}</div>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><foreignObject width="100%" height="100%">${xhtml}</foreignObject></svg>`;
  // A data: URL, not a blob: URL: Chromium taints the canvas for a foreignObject SVG loaded from a blob, and toDataURL throws.
  const image = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`);
  const scale = Math.min(2, window.devicePixelRatio || 1);
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(width * scale);
  canvas.height = Math.ceil(height * scale);
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas export is not available.");
  context.scale(scale, scale);
  context.drawImage(image, 0, 0, width, height);
  const link = document.createElement("a");
  link.href = canvas.toDataURL("image/png");
  link.download = sanitizeFileName(fileName);
  document.body.appendChild(link);
  link.click();
  link.remove();
}

function collectDocumentStyles(): string {
  return Array.from(document.styleSheets)
    .map((sheet) => {
      try {
        return Array.from(sheet.cssRules).map((rule) => rule.cssText).join("\n");
      } catch {
        return "";
      }
    })
    .filter(Boolean)
    .join("\n");
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Could not render export image."));
    image.src = url;
  });
}

function sanitizeFileName(fileName: string): string {
  const safe = fileName.replace(/[\\/:*?"<>|]+/g, "-").trim();
  return safe.toLowerCase().endsWith(".png") ? safe : `${safe}.png`;
}
