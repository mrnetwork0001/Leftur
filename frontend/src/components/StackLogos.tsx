// The stack Leftur is built on, with each project's own logo (files in
// public/logos, fetched from the projects' official sites and GitHub orgs).

export type StackItem = { name: string; src: string; href: string; note?: string };

export const STACK: Record<string, StackItem> = {
  cardano: { name: "Cardano", src: "/logos/cardano.svg", href: "https://cardano.org" },
  aiken: { name: "Aiken", src: "/logos/aiken.png", href: "https://aiken-lang.org" },
  contracts: {
    name: "contracts-library",
    src: "/logos/iog.png",
    href: "https://github.com/input-output-hk/contracts-library",
    note: "by IOG",
  },
  mesh: { name: "MeshJS", src: "/logos/meshjs.svg", href: "https://meshjs.dev" },
  yaci: { name: "Yaci DevKit", src: "/logos/yaci-devkit.svg", href: "https://devkit.yaci.xyz" },
  blockfrost: { name: "Blockfrost", src: "/logos/blockfrost.png", href: "https://blockfrost.io" },
  koios: { name: "Koios", src: "/logos/koios.svg", href: "https://koios.rest" },
};

export const STACK_ORDER = ["cardano", "aiken", "contracts", "mesh", "yaci", "blockfrost", "koios"] as const;

export function LogoMark({ item, size = 22 }: { item: StackItem; size?: number }) {
  return (
    <img
      src={item.src}
      alt=""
      width={size}
      height={size}
      loading="lazy"
      className={`shrink-0 object-contain ${item.src.endsWith("iog.png") ? "rounded-full ring-1 ring-white/30" : ""}`}
      style={{ width: size, height: size }}
    />
  );
}

/** A row of logo + name links. `size` is the logo height in px. */
export function StackLogos({ size = 22, className = "", muted = false }: { size?: number; className?: string; muted?: boolean }) {
  return (
    <ul className={`flex flex-wrap items-center gap-x-6 gap-y-3 ${className}`}>
      {STACK_ORDER.map((k) => {
        const item = STACK[k]!;
        return (
          <li key={k}>
            <a
              href={item.href}
              target="_blank"
              rel="noreferrer"
              title={item.note ? `${item.name} ${item.note}` : item.name}
              className={`group inline-flex items-center gap-2 transition ${muted ? "text-mute opacity-80 hover:opacity-100" : "text-dim"} hover:text-paper`}
            >
              <LogoMark item={item} size={size} />
              <span className="text-[14px]">{item.name}</span>
            </a>
          </li>
        );
      })}
    </ul>
  );
}
