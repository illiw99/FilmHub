import type { SelectHTMLAttributes } from "react";
import ActionIcon from "./action-icon";

export default function SessionSelect({
  showFilter = false,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & { showFilter?: boolean }) {
  return (
    <span className={showFilter ? "sessionSelect sessionSelectFilter" : "sessionSelect"}>
      {showFilter && <ActionIcon name="filter" />}
      <select {...props} />
      <ActionIcon name="chevron" />
    </span>
  );
}
