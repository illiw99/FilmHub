"use client";
import { useLocale } from "../../lib/locale";
import type { Film } from "../../lib/types";
import { useWorkspace } from "./workspaces";
import { exportPlays } from "./csv";
import { useExportCheck } from "./access";
import { gameOrder } from "../library/session-labels";
import { useFields } from "./fields";
import MetricsPanel, { type MetricMemory } from "./metrics-panel";
import "./metrics.css";
type Props = MetricMemory & {
  children?: React.ReactNode;
  api: string;
  films: Film[];
  game: string;
  scoped: boolean;
  whole: Film[];
  selected: number;
  onScope: (value: "selection" | "all") => void;
  replay: (ids: string[], label: string) => void;
};
export default function ReportScope({
  api,
  films,
  game,
  scoped,
  whole,
  selected,
  onScope,
  replay,
  calculation,
  remember,
  children,
}: Props) {
  const { t } = useLocale();
  const { fields, profileFor } = useFields();
  const { tools } = useWorkspace();
  const authorize = useExportCheck(api);
  const sample = [...films].sort(gameOrder);
  const title = scoped ? t("Current selection") : t("Whole session");
  return (
    <div className="reportScope">
      <div role="group" aria-label={t("Report scope")} className="reportScopeLine">
        <button
          className="secondary"
          type="button"
          aria-pressed={!scoped}
          onClick={() => onScope("all")}
        >
          {t("Whole session")} · {whole.length}
        </button>
        <button
          className="secondary"
          type="button"
          aria-pressed={scoped}
          onClick={() => onScope("selection")}
        >
          {t("Current selection")} · {selected}
        </button>
        <button
          className="secondary"
          type="button"
          disabled={!sample.length}
          onClick={() =>
            replay(
              sample.map((f) => f.id),
              title,
            )
          }
        >
          {t("Review sample")}
        </button>
        {tools.includes("export") && (
          <button
            type="button"
            className="secondary"
            disabled={!sample.length || authorize.busy}
            onClick={() =>
              void authorize.run(sample, () => exportPlays(sample, fields, profileFor), [game])
            }
          >
            {t("Sample CSV")}
          </button>
        )}
      </div>
      {scoped && !selected && <p role="status">{t("No clips in the current selection.")}</p>}
      {authorize.error && <p role="alert">{authorize.error}</p>}
      <MetricsPanel
        calculation={calculation}
        remember={remember}
        api={api}
        game={game}
        films={sample}
        whole={whole}
        replay={replay}
      />
      {children}
    </div>
  );
}
