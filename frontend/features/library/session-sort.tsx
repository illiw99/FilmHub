import { useLayoutEffect, useState } from "react";
import SessionSelect from "../../components/session-select";
import { useLocale } from "../../lib/locale";
import type { Identity } from "../../lib/types";

const orders = [
  ["recent", "Recent"],
  ["oldest", "Oldest first"],
  ["title", "Title A–Z"],
  ["week-asc", "Season · Week ascending", "Season · Week ↑"],
  ["week-desc", "Season · Week descending", "Season · Week ↓"],
] as const;
type Order = (typeof orders)[number][0];

function validOrder(value: string | null): Order {
  return orders.find(([order]) => order === value)?.[0] ?? "recent";
}

export function useSessionSort(identity: Identity | null) {
  const key = identity
    ? `filmhub:session-sort:${identity.mode}:${identity.user_id || identity.email || identity.username}`
    : null;
  const [sort, setSort] = useState<Order>("recent");
  const [defaultSort, setDefaultSort] = useState<Order>("recent");
  const [saveFailed, setSaveFailed] = useState(false);

  useLayoutEffect(() => {
    let saved: Order = "recent";
    try {
      if (key) saved = validOrder(localStorage.getItem(key));
    } catch {
      // Storage may be disabled. Temporary sorting still works.
    }
    setSort(saved);
    setDefaultSort(saved);
    setSaveFailed(false);
  }, [key]);

  function saveDefault(order: Order) {
    if (!key) return;
    try {
      localStorage.setItem(key, order);
      setDefaultSort(order);
      setSort(order);
      setSaveFailed(false);
    } catch {
      setSaveFailed(true);
    }
  }

  return { sort, setSort, preference: { defaultSort, saveDefault, saveFailed } };
}

export function SessionSort({
  value,
  onChange,
  preference = false,
}: {
  value: Order;
  onChange: (value: Order) => void;
  preference?: boolean;
}) {
  const { t } = useLocale();
  return (
    <SessionSelect
      id={preference ? "default-session-sort" : "library-sort"}
      aria-label={preference ? t("Default session order") : t("Sort library")}
      icon={preference ? undefined : "sort"}
      value={value}
      onChange={(event) => onChange(validOrder(event.target.value))}
    >
      {orders.map(([order, label, compact]) => (
        <option key={order} value={order} aria-label={t(label)}>
          {t(!preference && compact ? compact : label)}
        </option>
      ))}
    </SessionSelect>
  );
}
