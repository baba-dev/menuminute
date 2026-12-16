import Image from "next/image";
import Link from "next/link";
import {
  ArrowRight,
  ArrowUpRight,
  Download,
  HeartHandshake,
  QrCode,
  ShieldCheck,
} from "lucide-react";
import "./public-footer.css";

const groups = [
  {
    title: "Explore",
    links: [
      { label: "All features", href: "/features" },
      { label: "Industry solutions", href: "/solutions" },
      { label: "Tiffin & home chefs", href: "/tiffin" },
      { label: "Start for free", href: "/register" },
      { label: "Get the app", href: "/app" },
    ],
  },
  {
    title: "Company & ecosystem",
    links: [
      { label: "About MenuMinute", href: "/about" },
      { label: "BabaBuilds website", href: "https://bababuilds.com/", external: true },
      { label: "BabaBuilds ERP", href: "https://erp.bababuilds.com/", external: true },
      { label: "Contact", href: "/contact" },
      { label: "Careers", href: "/careers", soon: true },
    ],
  },
  {
    title: "Resources",
    links: [
      { label: "Food Encyclopedia", href: "/explore" },
      { label: "Help centre", href: "/help" },
      { label: "FAQs", href: "/help/faq" },
      { label: "User Guide", href: "/help/guide" },
      { label: "Documentation", href: "/docs" },
      {
        label: "Product Brochure (PDF)",
        href: "/brochure/MenuMinute-Restaurant-Brochure.pdf",
        download: true,
      },
    ],
  },
  {
    title: "Legal",
    links: [
      { label: "Privacy Policy", href: "/privacy" },
      { label: "Account deletion", href: "/delete-account" },
      { label: "Terms of Service", href: "/terms" },
      { label: "Cookie Policy", href: "/cookies" },
      { label: "Refund Policy", href: "/refund-policy" },
    ],
  },
];

function FooterAnchor({
  item,
}: {
  item: { label: string; href: string; external?: boolean; soon?: boolean; download?: boolean };
}) {
  const contents = (
    <>
      <span>{item.label}</span>
      {item.external && <ArrowUpRight size={13} aria-hidden="true" />}
      {item.download && <Download size={13} aria-hidden="true" />}
      {item.soon && <span className="mmf-soon">Soon</span>}
    </>
  );
  if (item.download) {
    return (
      <a href={item.href} download className="mmf-link">
        {contents}
      </a>
    );
  }
  return item.external ? (
    <a href={item.href} target="_blank" rel="noopener noreferrer" className="mmf-link">
      {contents}
      <span className="sr-only">(opens in a new tab)</span>
    </a>
  ) : (
    <Link href={item.href} className="mmf-link">
      {contents}
    </Link>
  );
}

/** Public pages only: not the merchant dashboard or restaurant customer menus. */
export function PublicFooter() {
  return (
    <footer className="mm-public-footer" data-testid="public-footer" aria-label="MenuMinute footer">
      <div className="mmf-container">
        <div className="mmf-intro">
          <div>
            <span className="mmf-eyebrow">
              <span className="mmf-spark" /> A better way to serve
            </span>
            <h2>
              Great food deserves a <em>beautiful first impression.</em>
            </h2>
            <p>
              From your very first QR menu to the possibilities ahead — thoughtfully made for every
              kind of restaurant.
            </p>
          </div>
          <Link href="/register" className="mmf-cta">
            Create your free menu <ArrowRight size={17} aria-hidden="true" />
          </Link>
        </div>
        <div className="mmf-main">
          <div className="mmf-brand">
            <Link href="/" className="mmf-brand-logo" aria-label="MenuMinute homepage">
              <Image
                src="/brand/logos/logo-horizontal-dark.svg"
                alt=""
                width={660}
                height={156}
                unoptimized
              />
            </Link>
            <p>One little scan. A whole lot of possibilities.</p>
            <div className="mmf-signature">
              <Image src="/brand/icons/icon-master.svg" alt="" width={27} height={27} unoptimized />
              <span>
                Part of the{" "}
                <a href="https://bababuilds.com/" target="_blank" rel="noopener noreferrer">
                  BabaBuilds <ArrowUpRight size={12} aria-hidden="true" />
                  <span className="sr-only">(opens in a new tab)</span>
                </a>{" "}
                ecosystem.
              </span>
            </div>
          </div>
          <nav className="mmf-nav" aria-label="Footer navigation">
            {groups.map((group) => (
              <div className="mmf-nav-group" key={group.title}>
                <h3>{group.title}</h3>
                <ul>
                  {group.links.map((item) => (
                    <li key={item.href}>
                      <FooterAnchor item={item} />
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>
        <div className="mmf-proof">
          <div className="mmf-trust">
            <div className="mmf-proof-label">
              Our product principles <span>MenuMinute originals · not external certifications</span>
            </div>
            <div className="mmf-marks">
              <span>
                <QrCode size={18} aria-hidden="true" /> QR-first
              </span>
              <span>
                <HeartHandshake size={18} aria-hidden="true" /> Restaurant-minded
              </span>
              <span>
                <ShieldCheck size={18} aria-hidden="true" /> Privacy-conscious design
              </span>
            </div>
          </div>
          <div className="mmf-payments">
            <div className="mmf-proof-label">
              Payment options <span>Secure checkout by Razorpay</span>
            </div>
            <Image
              src="/brand/footer/payment-options-preview.svg"
              alt="Illustrative payment marks. The payment methods available are shown at checkout when you subscribe."
              width={242}
              height={43}
              unoptimized
            />
          </div>
        </div>
        <div className="mmf-bottom">
          <p>
            © 2026 BabaBuilds. MenuMinute is a product operated by BabaBuilds, a sole proprietorship
            in Pilani, Rajasthan, India.
          </p>
          <span>
            Made with care for the people behind every plate. <span aria-hidden="true">✳</span>
          </span>
        </div>
      </div>
    </footer>
  );
}
