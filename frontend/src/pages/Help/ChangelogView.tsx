import changelog from "../../../../CHANGELOG.md?raw";
import { T } from "../../lib/i18n";

type ChangelogBlock =
  | { kind: "heading"; level: 2 | 3; text: string }
  | { kind: "paragraph"; text: string }
  | { kind: "list"; start: number | null; items: string[] };

function parseChangelog(source: string): ChangelogBlock[] {
  const blocks: ChangelogBlock[] = [];
  let paragraph: string[] = [];
  let list: string[] = [];
  let listStart: number | null = null;
  const flushParagraph = () => {
    if (paragraph.length) blocks.push({ kind: "paragraph", text: paragraph.join(" ") });
    paragraph = [];
  };
  const flushList = () => {
    if (list.length) blocks.push({ kind: "list", start: listStart, items: list });
    list = [];
  };

  for (const line of source.split(/\r?\n/)) {
    if (line.startsWith("# ")) continue;
    const heading = /^(#{2,3})\s+(.+)$/.exec(line);
    const listItem = /^(?:(\d+)\.|-) (.+)$/.exec(line);
    if (heading) {
      flushParagraph();
      flushList();
      blocks.push({ kind: "heading", level: heading[1].length as 2 | 3, text: heading[2] });
    } else if (listItem) {
      flushParagraph();
      const start = listItem[1] === undefined ? null : Number(listItem[1]);
      if (list.length && (listStart === null) !== (start === null)) flushList();
      if (!list.length) listStart = start;
      list.push(listItem[2]);
    } else if (!line.trim()) {
      flushParagraph();
      flushList();
    } else if (list.length && /^\s{2,}/.test(line)) {
      list[list.length - 1] += ` ${line.trim()}`;
    } else {
      flushList();
      paragraph.push(line.trim());
    }
  }
  flushParagraph();
  flushList();
  return blocks;
}

function inlineText(value: string) {
  return value.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).map((part, index) => {
    if (part.startsWith("**") && part.endsWith("**")) return <strong key={index}>{part.slice(2, -2)}</strong>;
    if (part.startsWith("`") && part.endsWith("`")) return <code key={index} className="rounded bg-bg-input px-1 py-0.5 font-mono text-[0.9em]">{part.slice(1, -1)}</code>;
    return part;
  });
}

const blocks = parseChangelog(changelog);

export function ChangelogView() {
  return (
    <section className="rounded-lg border border-line bg-bg-panel px-5 py-6 shadow-card sm:px-8">
      <div className="mx-auto max-w-4xl">
        <h2 className="text-2xl font-bold text-ink-primary"><T es="Novedades de Dagflow" en="What's new in Dagflow" /></h2>
        <p className="mt-1 text-sm text-ink-secondary"><T es="Cambios y límites conocidos de cada versión." en="Changes and known limitations for each release." /></p>
        <article className="mt-6 space-y-3">
          {blocks.map((block, index) => {
            if (block.kind === "heading") {
              return block.level === 2
                ? <h3 key={index} className="mt-10 border-b border-line pb-2 text-xl font-bold text-ink-primary first:mt-0">{block.text}</h3>
                : <h4
                    key={index}
                    id={block.text.startsWith("Resumen de la versión 1.0.2") ? "resumen-version-102" : undefined}
                    className="mt-7 scroll-mt-6 text-base font-bold text-ink-primary"
                  >{block.text}</h4>;
            }
            if (block.kind === "list") {
              const items = block.items.map((item, itemIndex) => <li key={itemIndex}>{inlineText(item)}</li>);
              const listClass = "space-y-2 pl-7 text-sm leading-6 text-ink-secondary marker:font-semibold marker:text-brand-500";
              return block.start === null
                ? <ul key={index} className={`list-disc ${listClass}`}>{items}</ul>
                : <ol key={index} start={block.start} className={`list-decimal ${listClass}`}>{items}</ol>;
            }
            return <p key={index} className="text-sm leading-6 text-ink-secondary">{inlineText(block.text)}</p>;
          })}
        </article>
      </div>
    </section>
  );
}
