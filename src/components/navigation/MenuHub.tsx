'use client';

/** A page of links taken from the person's own menu, so it never offers a page they cannot open or one that does not exist. */
import Link from 'next/link';
import { useNavItems } from '@/hooks/useNavItems';

export function MenuHub({ title, intro, empty, pick }: {
  title: string;
  intro: string;
  empty: string;
  /** Menu keys to show, by heading. A heading with nothing in it is left out. */
  pick: { heading: string; keys: string[] }[];
}) {
  const items = useNavItems();
  const byKey = new Map(items.flatMap((g) => [g, ...(g.children ?? [])]).map((i) => [i.key, i]));
  const groups = pick
    .map((g) => ({ heading: g.heading, links: g.keys.map((k) => byKey.get(k)).filter((i) => i?.href) }))
    .filter((g) => g.links.length);

  return (
    <div className="p-4 md:p-6 space-y-8 max-w-5xl">
      <div>
        <h1 className="text-2xl font-bold text-foreground">{title}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{groups.length ? intro : empty}</p>
      </div>
      {groups.map((g) => (
        <section key={g.heading}>
          <h2 className="mb-3 text-sm font-semibold text-muted-foreground">{g.heading}</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {g.links.map((i) => (
              <Link key={i!.key} href={i!.href!} className="flex items-center gap-3 rounded-xl border border-border bg-card p-4 text-sm font-medium text-foreground hover:border-[var(--color-primary)]">
                <span className="text-[var(--color-primary)]">{i!.icon}</span>
                {i!.label}
              </Link>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
