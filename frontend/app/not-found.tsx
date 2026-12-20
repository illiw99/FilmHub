"use client";
import Link from "next/link";
import ActionIcon from "../components/action-icon";
import BrandHome from "../components/brand-home";
import { useLocale } from "../lib/locale";

export default function NotFound() {
  const { t } = useLocale();
  return (
    <main className="filmApp accessScreen">
      <section className="accessCard" aria-labelledby="not-found-heading">
        <BrandHome />
        <p>404</p>
        <h1 id="not-found-heading">{t("Page not found")}</h1>
        <Link className="labelledTool" href="/">
          <ActionIcon name="back" />
          {t("Return to library")}
        </Link>
      </section>
    </main>
  );
}
