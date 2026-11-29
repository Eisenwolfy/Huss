import * as cheerio from "cheerio";
import type { AnyNode, Element, Text } from "domhandler";
import { keepsLink, withoutTracking, type PageLink } from "./links";

export type HtmlText = {
  text: string;
  title: string;
  links: PageLink[];
  images: PageImage[];
};

export type PageImage = { mark: string; url: string; name: string };

export const IMAGES_PER_PAGE = 8;
export const imageMark = (number: number) => `[[image ${number}]]`;
const DECORATION =
  /logo|icon|flag|banner|avatar|sprite|spinner|loading|loader|button|btn|arrow|captcha|badge|emblem|thumb|social|facebook|twitter|instagram|youtube|whatsapp|telegram|qr[-_]?code|placeholder|pixel|spacer|bg[-_.]|background/i;
const PICTURE_FILE = /\.(?:jpe?g|png|webp|bmp|tiff?)$/i;
const MIN_WIDTH = 300;
const MIN_HEIGHT = 120;

const NEVER_TEXT =
  "script,style,noscript,template,svg,canvas,iframe,object,embed,audio,video,map,head,link,meta,dialog";
const CONTROLS = "input,select,textarea,datalist,output,progress,meter,label";
const BOILERPLATE =
  "nav,footer,aside,[role=navigation],[role=banner],[role=contentinfo],[role=complementary]," +
  "[role=search],[role=dialog],[role=alertdialog],[aria-modal=true]," +
  "#s4-ribbonrow,#suiteBar,#suiteBarDelta,#ms-designer-ribbon,a[id^=TurnO]";
const FURNITURE =
  /(?:^|[\s_-])(?:nav|navbar|navigation|menu|menus|breadcrumbs?|sidebar|footer|skip|skiplink|share|sharing|social|cookies?|consent|gdpr|onetrust|cookiebot|newsletter|subscribe|popup|modal|offcanvas|pagination|pager)(?:$|[\s_-])/i;
const TAB =
  "[data-toggle=tab],[data-toggle=pill],[data-bs-toggle=tab],[data-bs-toggle=pill],[role=tab]";
const CONTENT_FIRST = "main,article,[role=main]";
const CONTENT_SECOND = "#main-content,#maincontent,#main,#content,.main-content";

const BLOCK = new Set(
  (
    "address article aside blockquote body caption center dd details dir div dl dt fieldset figcaption " +
    "figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr html legend li main menu nav ol p pre section " +
    "summary table tbody td tfoot th thead tr ul"
  ).split(" "),
);
const HEADING = /^h[1-6]$/;
const NESTED_IN_ITEM = new Set(["ul", "ol", "table", "dl"]);
const BULLET = /^[•·▪●◦‣■□➢►❖✔✓*-]\s+(?=\S)/;
const ONLY_PUNCTUATION = /^[\s|·•»›>\-–—/\\*:;,.]*$/;
const COUNTED = "views?|hits|조회수?|閱讀次數|瀏覽次數|浏览次数|点击数?|просмотр(?:ов|ы|а)?|lượt xem";
const COUNTER = new RegExp(
  `^(?:(?:counter|page ?views?|viewed|read|visitors?|visitor counter|total visitors?|web traffic statistics|${COUNTED})` +
    `\\s*[:：]?\\s*[\\d,.]+(?:\\s*(?:times|views))?|[\\d,.]+\\s*(?:${COUNTED}))$`,
  "i",
);
const TRAILING_COUNT = /[\s•·|,–-]*\b[\d,.]{2,}\s+(?:views?|hits)\s*$/i;

function isText(node: AnyNode): node is Text {
  return node.type === "text";
}

function isTag(node: AnyNode): node is Element {
  return node.type === "tag";
}

export function tidy(text: string) {
  return text
    .replace(/[\u0000\u00ad\u200b-\u200d\u2060\ufeff]/g, "")
    .replace(/[^\S\n]+/g, " ")
    .trim();
}

function oneLine(text: string) {
  return tidy(text.replace(/\s+/g, " "));
}

function flatten(text: string) {
  let out = "";
  for (const raw of text.split("\n")) {
    const line = tidy(raw).replace(BULLET, "");
    if (!line || ONLY_PUNCTUATION.test(line)) continue;
    if (!out) out = line;
    else out += (/[.!?:;,]$/.test(out) ? " " : "; ") + line;
  }
  return out;
}

type Block =
  | { kind: "p" | "h" | "li"; text: string }
  | { kind: "row"; text: string; table: number };

class Renderer {
  readonly blocks: Block[] = [];
  readonly images: PageImage[] = [];
  private buffer = "";
  private tables = 0;

  constructor(
    private readonly $: cheerio.CheerioAPI,
    private readonly pageUrl: string,
    private readonly baseUrl: string,
  ) {}

  finish() {
    this.flush();
    const lines: string[] = [];
    let previous: Block | undefined;
    for (const block of this.blocks) {
      if (block.kind === "li" && COUNTER.test(block.text.slice(2))) continue;
      if (previous && block.kind !== "row" && block.kind === previous.kind && block.text === previous.text) {
        continue;
      }
      if (previous) {
        const together =
          (block.kind === "li" && previous.kind === "li") ||
          (block.kind === "row" && previous.kind === "row" && block.table === previous.table);
        if (!together) lines.push("");
      }
      lines.push(block.text);
      previous = block;
    }
    return lines.join("\n");
  }

  walk(nodes: AnyNode[]) {
    for (const node of nodes) {
      if (isText(node)) {
        this.buffer += node.data.replace(/\s+/g, " ");
        continue;
      }
      if (!isTag(node)) continue;
      const name = node.name;
      if (name === "br") {
        this.buffer += "\n";
      } else if (name === "a") {
        this.buffer += this.link(node);
        if (!oneLine(this.inline(node.children))) {
          for (const inner of this.$(node).find("img").toArray()) this.mark(inner);
        }
      } else if (name === "img") {
        this.mark(node);
      } else if (HEADING.test(name)) {
        this.flush();
        const text = oneLine(this.inline(node.children));
        if (text.length > 300 || this.$(node).find("table,ul,ol").length) {
          this.walk(node.children);
          this.flush();
          continue;
        }
        const level = name === "h1" ? "#" : name === "h2" ? "##" : "###";
        if (text && !ONLY_PUNCTUATION.test(text)) this.blocks.push({ kind: "h", text: `${level} ${text}` });
      } else if (name === "li") {
        this.flush();
        this.listItem(node);
      } else if (name === "table") {
        this.flush();
        this.table(node);
      } else if (name === "dl") {
        this.flush();
        this.definitions(node);
      } else if (name === "pre") {
        this.flush();
        this.buffer = this.$(node).text();
        this.flush();
      } else if (BLOCK.has(name)) {
        this.flush();
        const title = name === "p" || name === "div" ? this.boldTitle(node) : "";
        if (title) this.blocks.push({ kind: "h", text: `### ${title}` });
        else this.walk(node.children);
        this.flush();
      } else {
        this.walk(node.children);
      }
    }
  }

  private mark(node: Element) {
    const image = this.images.length < IMAGES_PER_PAGE ? this.picture(node) : undefined;
    if (!image) return;
    this.flush();
    this.images.push(image);
    this.blocks.push({ kind: "p", text: image.mark });
  }

  private picture(node: Element): PageImage | undefined {
    const $node = this.$(node);
    const source = ["src", "data-src", "data-lazy-src", "data-original"]
      .map((name) => ($node.attr(name) ?? "").trim())
      .find((value) => value && !value.startsWith("data:"));
    if (!source) return undefined;
    let url: URL;
    try {
      url = new URL(source, this.baseUrl);
    } catch {
      return undefined;
    }
    if (!/^https?:$/.test(url.protocol) || /\.(?:svg|gif|ico)$/i.test(url.pathname)) return undefined;
    if (this.images.some((image) => image.url === url.href)) return undefined;
    const style = $node.attr("style") ?? "";
    const declared = (name: string) =>
      Number.parseInt($node.attr(name) ?? "", 10) || Number.parseInt(style.match(new RegExp(`(?:^|[;\\s])${name}\\s*:\\s*(\\d+)px`))?.[1] ?? "", 10) || 0;
    const width = declared("width");
    const height = declared("height");
    if ((width && width < MIN_WIDTH) || (height && height < MIN_HEIGHT)) return undefined;
    const file = decodeURIComponent(url.pathname.split("/").pop() ?? "");
    const alt = oneLine($node.attr("alt") ?? "");
    if (DECORATION.test(`${file} ${$node.attr("class") ?? ""} ${$node.attr("id") ?? ""} ${alt}`)) return undefined;
    const link = $node.closest("a[href]").attr("href");
    if (link && !PICTURE_FILE.test(link.split(/[?#]/)[0])) return undefined;
    return { mark: imageMark(this.images.length + 1), url: url.href, name: alt || file };
  }

  private flush() {
    const text = this.buffer;
    this.buffer = "";
    if (!text.trim()) return;
    for (const paragraph of text.split(/\n(?:\s*\n)+/)) {
      let lines: string[] = [];
      const end = () => {
        if (lines.length) this.blocks.push({ kind: "p", text: lines.join("\n") });
        lines = [];
      };
      for (const raw of paragraph.split("\n")) {
        const line = tidy(raw).replace(/^(?:\|\s*)+/, "").replace(TRAILING_COUNT, "");
        if (!line || ONLY_PUNCTUATION.test(line) || COUNTER.test(line)) continue;
        if (BULLET.test(line)) {
          end();
          this.blocks.push({ kind: "li", text: `- ${line.replace(BULLET, "")}` });
        } else {
          lines.push(line);
        }
      }
      end();
    }
  }

  private inline(nodes: AnyNode[], skip?: ReadonlySet<string>): string {
    let out = "";
    for (const node of nodes) {
      if (isText(node)) {
        out += node.data.replace(/\s+/g, " ");
        continue;
      }
      if (!isTag(node)) continue;
      const name = node.name;
      if (skip?.has(name) || name === "img") continue;
      if (name === "br") out += "\n";
      else if (name === "a") out += this.link(node);
      else {
        const inner = this.inline(node.children, skip);
        out += BLOCK.has(name) ? `\n${inner}\n` : inner;
      }
    }
    return out;
  }

  private link(node: Element) {
    const $node = this.$(node);
    const href = ($node.attr("href") ?? "").trim();
    let text = oneLine(this.inline(node.children));
    let target: URL | null = null;
    if (href && !href.startsWith("#") && !/^(javascript|mailto|tel|data):/i.test(href)) {
      try {
        target = new URL(href, this.baseUrl);
      } catch {
        target = null;
      }
    }
    if (!target || !/^https?:$/.test(target.protocol)) return text;
    if (!text) {
      text = oneLine(
        $node.attr("title") ?? $node.attr("aria-label") ?? $node.find("img[alt]").first().attr("alt") ?? "",
      );
    }
    if (!keepsLink(text, target.href, this.pageUrl)) return text;
    if (!text) text = target.pathname.split("/").pop() || target.hostname;
    const address = withoutTracking(target).replace(/\s/g, "%20").replace(/\(/g, "%28").replace(/\)/g, "%29");
    return `[${text.replace(/[[\]]/g, "")}](${address})`;
  }

  private boldTitle(node: Element) {
    let bold = "";
    for (const child of node.children) {
      if (isText(child)) {
        if (child.data.trim()) return "";
      } else if (isTag(child)) {
        if (child.name !== "strong" && child.name !== "b") return "";
        if (this.$(child).find("br,a").length) return "";
        bold += this.$(child).text();
      }
    }
    const title = oneLine(bold);
    if (title.length < 3 || title.length > 80) return "";
    if (/[.,;]$/.test(title) || !/\p{L}/u.test(title)) return "";
    return title;
  }

  private listItem(node: Element) {
    const $node = this.$(node);
    if ($node.find("h1,h2,h3,h4,h5,h6").length || $node.find("p").length > 2) {
      this.walk(node.children);
      this.flush();
      return;
    }
    const text = flatten(this.inline(node.children, NESTED_IN_ITEM)).replace(TRAILING_COUNT, "");
    if (text) this.blocks.push({ kind: "li", text: `- ${text}` });
    $node
      .find("ul,ol,table,dl")
      .filter((_, inner) => this.$(inner).parentsUntil(node, "ul,ol,table,dl").length === 0)
      .each((_, inner) => {
        this.walk([inner]);
        this.flush();
      });
  }

  private definitions(node: Element) {
    const $ = this.$;
    let term = "";
    let used = true;
    const endTerm = () => {
      if (!used && term) this.blocks.push({ kind: "p", text: term });
    };
    $(node)
      .find("dt,dd")
      .filter((_, part) => $(part).closest("dl")[0] === node)
      .each((_, part) => {
        if (part.name === "dt") {
          endTerm();
          term = flatten(this.inline(part.children));
          used = false;
          return;
        }
        const text = flatten(this.inline(part.children, NESTED_IN_ITEM));
        if (text) {
          this.blocks.push({ kind: "li", text: term ? `- ${term}${/[:?]$/.test(term) ? "" : ":"} ${text}` : `- ${text}` });
          used = true;
        }
        $(part)
          .find("ul,ol,table,dl")
          .filter((_, inner) => $(inner).parentsUntil(part, "ul,ol,table,dl").length === 0)
          .each((_, inner) => {
            this.walk([inner]);
            this.flush();
          });
      });
    endTerm();
  }

  private table(node: Element) {
    const $ = this.$;
    const own = <T extends Element>(_: number, inner: T) => $(inner).closest("table")[0] === node;
    const rows = $(node).find("tr").filter(own).toArray();
    const cellsOf = (row: Element) => $(row).children("td,th").toArray();
    const widest = Math.max(0, ...rows.map((row) => cellsOf(row).length));
    const blocky = "p,div,ul,ol,h1,h2,h3,h4,h5,h6";
    const layout =
      $(node).find("table").length > 0 ||
      $(node).attr("role") === "presentation" ||
      widest <= 1 ||
      (rows.length === 1 && $(rows[0]).find(blocky).length > 0);
    if (layout) {
      for (const row of rows) {
        for (const cell of cellsOf(row)) {
          this.walk(cell.children);
          this.flush();
        }
      }
      return;
    }

    const caption = oneLine($(node).children("caption").text());
    if (caption) this.blocks.push({ kind: "p", text: caption });
    const table = ++this.tables;
    const spanning: ({ text: string; rows: number } | undefined)[] = [];
    for (const row of rows) {
      const cells: string[] = [];
      const takeSpanning = () => {
        for (let held = spanning[cells.length]; held && held.rows > 0; held = spanning[cells.length]) {
          held.rows--;
          cells.push(held.text);
        }
      };
      for (const cell of cellsOf(row)) {
        takeSpanning();
        const text = flatten(this.inline(cell.children)).replace(/\|/g, "/");
        const columns = Math.min(Math.max(Number.parseInt($(cell).attr("colspan") ?? "", 10) || 1, 1), 50);
        const rowSpan = Math.min(Math.max(Number.parseInt($(cell).attr("rowspan") ?? "", 10) || 1, 1), 200);
        for (let index = 0; index < columns; index++) {
          const shown = index === 0 ? text : "";
          if (rowSpan > 1) spanning[cells.length] = { text: shown.length <= 120 ? shown : "", rows: rowSpan - 1 };
          cells.push(shown);
        }
      }
      takeSpanning();
      if (cells.some(Boolean)) this.blocks.push({ kind: "row", text: `| ${cells.join(" | ")} |`, table });
    }
  }
}

function textLength($: cheerio.CheerioAPI, node: Element) {
  return $(node).text().replace(/\s+/g, " ").trim().length;
}

function collectLinks($: cheerio.CheerioAPI, scope: cheerio.Cheerio<AnyNode>, baseUrl: string) {
  const links: PageLink[] = [];
  scope.find("a[href]").each((_, anchor) => {
    const href = ($(anchor).attr("href") ?? "").trim();
    if (!href || href.startsWith("#")) return;
    try {
      const url = new URL(href, baseUrl);
      if (!/^https?:$/.test(url.protocol)) return;
      const text = oneLine($(anchor).text()) || oneLine($(anchor).attr("title") ?? "");
      links.push({ url: url.href, text });
    } catch {
    }
  });
  return links;
}

export const HIDDEN_SECTION = "(not shown on the page)";
const TAB_PANEL = ".tab-pane,[role=tabpanel]";

function tabTarget($tab: cheerio.Cheerio<Element>) {
  const controls = $tab.attr("aria-controls");
  const target =
    $tab.attr("data-bs-target") ?? $tab.attr("data-target") ?? (controls ? `#${controls}` : $tab.attr("href")) ?? "";
  return /^#[^\s"\\]+$/.test(target) ? target.slice(1) : "";
}

function commentedOutTabs($: cheerio.CheerioAPI) {
  const labels = new Map<string, string>();
  $("*")
    .contents()
    .each((_, node) => {
      if (node.type !== "comment" || !/toggle|role\s*=\s*["']?tab/i.test(node.data)) return;
      const $comment = cheerio.load(node.data, null, false);
      $comment(TAB).each((_, tab) => {
        const id = tabTarget($comment(tab));
        const label = oneLine($comment(tab).text());
        if (id && label) labels.set(id, label);
      });
    });
  return labels;
}

function labelTabPanels($: cheerio.CheerioAPI, commentedOut: ReadonlyMap<string, string>) {
  const labelled = new Set<Element>();
  $(TAB).each((_, tab) => {
    const $tab = $(tab);
    const id = tabTarget($tab);
    const label = oneLine($tab.text());
    if (!label || !id) return;
    const panel = $(`[id="${id}"]`).first();
    if (!panel.length) return;
    panel.prepend($("<h4></h4>").text(label));
    labelled.add(panel[0] as Element);
    $tab.remove();
  });
  $(TAB_PANEL).each((_, panel) => {
    if (labelled.has(panel)) return;
    if (!$(panel).text().trim()) return;
    const siblings = $(panel).siblings(TAB_PANEL).toArray();
    if (!siblings.length) return;
    const label = commentedOut.get($(panel).attr("id") ?? "");
    const orphan = label !== undefined || siblings.some((sibling) => labelled.has(sibling));
    const heading = orphan ? `${label ?? "Untitled section"} ${HIDDEN_SECTION}` : "Untitled tab";
    if (orphan) $(panel).find("h1,h2,h3,h4,h5,h6").each((_, inner) => void $(inner).append(` ${HIDDEN_SECTION}`));
    $(panel).prepend($("<h4></h4>").text(heading));
  });
}

function removeBoilerplate($: cheerio.CheerioAPI) {
  $(NEVER_TEXT).remove();
  const commentedOut = commentedOutTabs($);
  $("*")
    .contents()
    .filter((_, node) => node.type === "comment")
    .remove();
  labelTabPanels($, commentedOut);
  $(CONTROLS).remove();
  $("button").each((_, button) => {
    const $button = $(button);
    const opens =
      $button.closest("h1,h2,h3,h4,h5,h6,summary,dt").length > 0 ||
      ["aria-expanded", "aria-controls", "data-toggle", "data-bs-toggle"].some(
        (name) => $button.attr(name) !== undefined,
      );
    if (!opens) $button.remove();
  });
  $(BOILERPLATE).remove();
  $("a").each((_, anchor) => {
    if (/^skip (?:to|over|ribbon|nav)/i.test($(anchor).text().trim())) $(anchor).remove();
  });
  $("header").each((_, header) => {
    if (!$(header).closest("main,article,section,[role=main]").length) $(header).remove();
  });
  const body = $("body")[0] ?? $.root().children()[0];
  const whole = body && isTag(body) ? textLength($, body) : 0;
  $("[class],[id]").each((_, node) => {
    if (["html", "body", "main", "article"].includes(node.name)) return;
    const names = `${$(node).attr("id") ?? ""} ${$(node).attr("class") ?? ""}`;
    if (!FURNITURE.test(names)) return;
    if (textLength($, node) > whole * 0.4) return;
    $(node).remove();
  });
}

function contentRoot($: cheerio.CheerioAPI): cheerio.Cheerio<AnyNode> {
  const body = $("body").first();
  const whole: cheerio.Cheerio<AnyNode> = body.length ? body : $.root();
  const total = whole.text().replace(/\s+/g, " ").trim().length;
  for (const selector of [CONTENT_FIRST, CONTENT_SECOND]) {
    let best: Element | undefined;
    let bestLength = 0;
    $(selector).each((_, node) => {
      if (!isTag(node)) return;
      const length = textLength($, node);
      if (length > bestLength) {
        best = node;
        bestLength = length;
      }
    });
    if (best && bestLength >= total * 0.6) return $(best);
  }
  return whole;
}

export function htmlToText(html: string | Uint8Array, pageUrl: string, charset?: string): HtmlText {
  const $ =
    typeof html === "string"
      ? cheerio.load(html)
      : cheerio.loadBuffer(Buffer.from(html), {
          encoding: charset ? { transportLayerEncodingLabel: charset } : undefined,
        });
  let baseUrl = pageUrl;
  try {
    baseUrl = new URL($("base[href]").first().attr("href") ?? "", pageUrl).href;
  } catch {
  }
  const pageTitle = oneLine($("title").first().text());
  const everyLink = collectLinks($, $.root(), baseUrl);

  removeBoilerplate($);
  const root = contentRoot($);
  const renderer = new Renderer($, pageUrl, baseUrl);
  renderer.walk(root.toArray().flatMap((node) => (isTag(node) ? [node] : "children" in node ? node.children : [])));
  const text = renderer.finish();

  const inContent = collectLinks($, root, baseUrl);
  const first = new Set(inContent.map((link) => link.url));
  const links = [...inContent, ...everyLink.filter((link) => !first.has(link.url))];
  const title = pageTitle || oneLine($("h1").first().text());
  return { text, title, links, images: renderer.images };
}
