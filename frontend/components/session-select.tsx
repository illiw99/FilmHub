import type { SelectHTMLAttributes } from "react";
import ActionIcon from "./action-icon";

export default function SessionSelect({
  icon,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & { icon?: "filter" | "sort" }) {
  return (
    <span className={icon ? "sessionSelect sessionSelectFilter" : "sessionSelect"}>
      {icon && <ActionIcon name={icon} />}
      <select {...props} />
      <ActionIcon name="chevron" />
    </span>
  );
}
