import { useEffect, useState } from "react";
import { Link, Navigate, NavLink, useParams } from "react-router-dom";
import { ALL_PAGES, DOCS } from "./content";

// /docs/:slug — sidebar of groups → pages on the left (a collapsible list on
// phones), the article on the right, and a previous / next pager. Every list
// comes from DOCS in content.tsx.

function Sidebar({ onPick }: { onPick?: () => void }) {
  return (
    <nav aria-label="Docs" className="space-y-7">
      {DOCS.map((g) => (
        <div key={g.label}>
          <div className="label !text-azure">{g.label}</div>
          <ul className="mt-3 border-l border-white/[0.08]">
            {g.pages.map((p) => (
              <li key={p.slug}>
                <NavLink
                  to={`/docs/${p.slug}`}
                  onClick={onPick}
                  className={({ isActive }) =>
                    `-ml-px block border-l py-1.5 pl-4 pr-2 text-[14px] transition ${
                      isActive
                        ? "border-cobalt bg-cobalt/[0.08] text-paper"
                        : "border-transparent text-mute hover:border-white/25 hover:text-paper"
                    }`
                  }
                >
                  {p.title} {p.accent?.replace(/\.$/, "")}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

export function DocsPage() {
  const { slug } = useParams();
  const [open, setOpen] = useState(false);
  const i = ALL_PAGES.findIndex((p) => p.slug === slug);
  useEffect(() => setOpen(false), [slug]);
  if (i < 0) return <Navigate to={`/docs/${ALL_PAGES[0]!.slug}`} replace />;
  const page = ALL_PAGES[i]!;
  const prev = ALL_PAGES[i - 1];
  const next = ALL_PAGES[i + 1];

  return (
    <div className="mx-auto max-w-page px-5 pt-10 lg:pt-14">
      <div className="grid gap-10 lg:grid-cols-[240px_minmax(0,1fr)] lg:gap-16">
        <aside className="lg:sticky lg:top-24 lg:max-h-[calc(100dvh-7rem)] lg:self-start lg:overflow-y-auto lg:pb-10">
          <button
            className="flex w-full items-center justify-between rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3 text-left lg:hidden"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
          >
            <span>
              <span className="label block">Docs · {page.group}</span>
              <span className="mt-1 block text-[15px] text-paper">
                {page.title} {page.accent}
              </span>
            </span>
            <span className="font-mono text-lg text-azure">{open ? "−" : "+"}</span>
          </button>
          <div className={`${open ? "mt-4 block" : "hidden"} lg:mt-0 lg:block`}>
            <Sidebar onPick={() => setOpen(false)} />
          </div>
        </aside>

        <article className="min-w-0 max-w-[780px] pb-10">
          <div className="label">{page.group}</div>
          <h1 className="mt-4 text-[clamp(2.2rem,4.6vw,3.4rem)] font-light leading-[1.05] tracking-[-0.03em] text-paper">
            {page.title} {page.accent && <span className="font-display italic text-azure">{page.accent}</span>}
          </h1>
          <p className="mt-4 text-[17px] text-dim">{page.blurb}</p>
          <div className="doc mt-10">{page.body()}</div>

          <div className="mt-16 grid gap-3 border-t border-white/[0.07] pt-8 sm:grid-cols-2">
            {prev ? (
              <Link to={`/docs/${prev.slug}`} className="glass block p-5 transition hover:bg-white/[0.02]">
                <span className="label">← Previous</span>
                <span className="mt-2 block text-paper">
                  {prev.title} {prev.accent}
                </span>
              </Link>
            ) : (
              <span />
            )}
            {next && (
              <Link to={`/docs/${next.slug}`} className="glass block p-5 text-right transition hover:bg-white/[0.02]">
                <span className="label">Next →</span>
                <span className="mt-2 block text-paper">
                  {next.title} {next.accent}
                </span>
              </Link>
            )}
          </div>
        </article>
      </div>
    </div>
  );
}
