export async function exportElementAsPng(element: HTMLElement, fileName: string): Promise<void> {
  const rect = element.getBoundingClientRect();
  const nodes = Array.from(element.querySelectorAll<HTMLElement>("*"));
  const scrolledX = nodes.flatMap((node, index) => (/auto|scroll/.test(getComputedStyle(node).overflowX) && node.scrollWidth > node.clientWidth ? [index] : []));
  const hiddenWidth = Math.max(0, ...scrolledX.map((index) => nodes[index].scrollWidth - nodes[index].clientWidth));
  const width = Math.ceil(rect.width + hiddenWidth);
  const height = Math.ceil(Math.max(rect.height, element.scrollHeight));
  if (!width || !height) throw new Error("Cannot export an empty element.");

  const clone = element.cloneNode(true) as HTMLElement;
  const cloneNodes = clone.querySelectorAll<HTMLElement>("*");
  scrolledX.forEach((index) => {
    cloneNodes[index].style.overflow = "visible";
  });
  clone.querySelectorAll("[data-export-ignore='true']").forEach((node) => node.remove());
  clone.style.width = `${width}px`;
  clone.style.height = `${height}px`;
  clone.style.margin = "0";
  clone.style.transform = "none";

  const css = collectDocumentStyles();
  const fonts = await embeddedFonts(element, clone.textContent ?? "");
  const background = getComputedStyle(element).backgroundColor || "#ffffff";
  // foreignObject content must be well-formed XML: no doctype, void elements closed, the stylesheet in CDATA.
  const body = new XMLSerializer().serializeToString(clone);
  const computed = getComputedStyle(element);
  // The image is drawn on its own page, so it needs to be told which theme the screen shows.
  const scheme = computed.colorScheme === "light dark" ? (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light") : computed.colorScheme;
  const bodyTypography = `.export-root{color-scheme:${scheme};font-family:${computed.fontFamily};color:${computed.color};-webkit-font-smoothing:antialiased;}`;
  const styles = `${fonts}\n${css}\n*{box-sizing:border-box;}\n${bodyTypography}`.replace(/]]>/g, "]]]]><![CDATA[>");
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

function documentRules(): CSSRule[] {
  return Array.from(document.styleSheets).flatMap((sheet) => {
    try {
      return Array.from(sheet.cssRules);
    } catch {
      return [];
    }
  });
}

function collectDocumentStyles(): string {
  return documentRules()
    .filter((rule) => !(rule instanceof CSSFontFaceRule))
    .map((rule) => rule.cssText)
    .join("\n");
}

/** The image cannot fetch anything, so each @font-face the element's families and text need is inlined as data: URLs. */
async function embeddedFonts(element: HTMLElement, text: string): Promise<string> {
  const families = new Set([element, ...element.querySelectorAll("*")].flatMap((node) => getComputedStyle(node).fontFamily.split(",").map(unquote)));
  const codePoints = [...new Set(Array.from(text, (char) => char.codePointAt(0) ?? 0))];
  const faces = documentRules().filter(
    (rule): rule is CSSFontFaceRule =>
      rule instanceof CSSFontFaceRule && families.has(unquote(rule.style.getPropertyValue("font-family"))) && coversAny(rule.style.getPropertyValue("unicode-range"), codePoints),
  );
  const inlined = await Promise.all(faces.map((face) => inlineUrls(face.cssText, face.parentStyleSheet?.href ?? document.baseURI).catch(() => "")));
  return inlined.join("\n");
}

function unquote(family: string): string {
  return family.trim().replace(/^["']|["']$/g, "");
}

function coversAny(unicodeRange: string, codePoints: number[]): boolean {
  if (!unicodeRange.trim()) return true;
  const ranges = unicodeRange.split(",").map((token) => {
    const [start, end = start] = token.trim().replace(/^u\+/i, "").split("-");
    return [parseInt(start.replace(/\?/g, "0"), 16), parseInt(end.replace(/\?/g, "f"), 16)] as const;
  });
  return codePoints.some((point) => ranges.some(([low, high]) => point >= low && point <= high));
}

async function inlineUrls(cssText: string, base: string): Promise<string> {
  const urls = [...cssText.matchAll(/url\((["']?)(?!data:)([^"')]+)\1\)/g)];
  const dataUrls = await Promise.all(urls.map(([, , url]) => fetchAsDataUrl(new URL(url, base).href)));
  return urls.reduce((css, [match], index) => css.replace(match, `url("${dataUrls[index]}")`), cssText);
}

async function fetchAsDataUrl(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`Could not load ${url}`);
  const blob = await response.blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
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
