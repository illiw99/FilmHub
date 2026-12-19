import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from "react";

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant: "primary" | "secondary";
};

/** Standard text actions; preserve native button and form semantics. */
export function Button({ variant, className = "", ...props }: ButtonProps) {
  return <button className={`${variant} ${className}`.trim()} {...props} />;
}

/** Icon-only action; a descriptive accessible name is required. */
export function IconButton({
  label,
  className = "",
  type = "button",
  ...props
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-label"> & { label: string }) {
  return (
    <button
      type={type}
      aria-label={label}
      title={label}
      className={`uiIconButton ${className}`.trim()}
      {...props}
    />
  );
}

/** A labelled control. Supply an id on the control and the matching htmlFor. */
export function Field({
  label,
  htmlFor,
  children,
  className = "",
}: {
  label: ReactNode;
  htmlFor: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`uiField ${className}`.trim()}>
      <label htmlFor={htmlFor}>{label}</label>
      {children}
    </div>
  );
}

export function FormGrid({ className = "", ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={`uiFormGrid ${className}`.trim()} {...props} />;
}

export function Actions({ className = "", ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={`uiActions ${className}`.trim()} {...props} />;
}

export function Panel({ className = "", ...props }: HTMLAttributes<HTMLElement>) {
  return <section className={`uiPanel ${className}`.trim()} {...props} />;
}

export function Feedback({
  kind,
  className = "",
  ...props
}: HTMLAttributes<HTMLParagraphElement> & { kind: "error" | "status" }) {
  return (
    <p
      role={kind === "error" ? "alert" : "status"}
      className={`uiFeedback uiFeedback--${kind} ${className}`.trim()}
      {...props}
    />
  );
}
