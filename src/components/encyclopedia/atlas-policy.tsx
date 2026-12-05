import Link from "next/link";

export function AtlasPolicy({
  title,
  lead,
  sections,
}: {
  title: string;
  lead: string;
  sections: readonly (readonly [string, string])[];
}) {
  return (
    <main id="atlas-main" className="atlas-wrap">
      <section className="atlas-page-intro">
        <span className="atlas-kicker">THE ATLAS / TRUST</span>
        <h1>{title}</h1>
        <p>{lead}</p>
      </section>
      <article className="atlas-content-section">
        {sections.map(([heading, copy]) => (
          <section key={heading} className="atlas-prose-section">
            <h2>{heading}</h2>
            <p>{copy}</p>
          </section>
        ))}
        <nav aria-label="Editorial information" className="atlas-filter-nav">
          {["about", "editorial-policy", "contributors", "corrections", "image-policy"].map(
            (slug) => (
              <Link className="atlas-filter" key={slug} href={"/explore/" + slug}>
                {slug.replaceAll("-", " ")}
              </Link>
            )
          )}
          <Link className="atlas-filter" href="/contact">
            Contact MenuMinute
          </Link>
        </nav>
      </article>
    </main>
  );
}
