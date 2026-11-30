import type { ReactNode } from "react";

/**
 * A PDF handout's pages, in order, each a picture with its page number. The pictures were drawn from the PDF on the
 * DM's computer; this never sees a PDF. `picture` draws one page (players have it from the DM, the studio from its
 * store), and `limit` shows only the first pages, still numbered out of all of them.
 */
export function HandoutPages({ title, pages, picture, limit }: { title: string; pages: readonly string[]; picture: (id: string, alt: string) => ReactNode; limit?: number }) {
  if (!pages.length) return null;
  const total = pages.length;
  return (
    <ol className="handout-pages" aria-label={`${title}, ${total === 1 ? "1 page" : `${total} pages`}`}>
      {pages.slice(0, limit ?? total).map((id, i) => (
        <li key={id}>
          {picture(id, `${title}, page ${i + 1}`)}
          <span className="muted small">
            Page {i + 1} of {total}
          </span>
        </li>
      ))}
    </ol>
  );
}
