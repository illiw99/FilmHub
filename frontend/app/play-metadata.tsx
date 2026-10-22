"use client";
import { useState, type FormEvent } from "react";
import { apiJson } from "./api-client";
import type { Film } from "./types";

const callFields = [
  ["formation", "Formation"], ["offense_call", "O# Call"], ["defense_call", "D# Call"], ["result", "Result"],
] as const;

export default function PlayMetadata({ api, film, films, disabled, onBusyChange, onSaved, onCancel }: {
  api: string; film: Film; films: Film[]; disabled: boolean;
  onBusyChange: (busy: boolean) => void; onSaved: (film: Film) => void; onCancel: () => void;
}) {
  const [error, setError] = useState("");
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (key: string) => String(data.get(key) || "").trim();
    const payload = {
      down: text("down") ? Number(text("down")) : null,
      distance: text("distance") ? Number(text("distance")) : null,
      formation: text("formation"), offense_call: text("offense_call"), defense_call: text("defense_call"),
      result: text("result"), tags: text("tags").split(",").map(tag => tag.trim()).filter(Boolean), comment: text("comment"),
    };
    onBusyChange(true); setError("");
    try {
      onSaved(await apiJson<Film>(`${api}/api/films/${film.id}`, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
      }));
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save play information."); }
    finally { onBusyChange(false); }
  }
  return <form className="playMetadata" onSubmit={save} aria-label={`Edit play information for ${film.title}`}>
    <h3>Play information · {film.title}</h3>
    {error && <p className="notice error" role="alert">{error}</p>}
    <fieldset disabled={disabled}>
      <div className="playMetadataFields">
        <label>Down<select name="down" defaultValue={film.down ?? ""}><option value="">—</option>{[1, 2, 3, 4].map(down => <option key={down} value={down}>{down}</option>)}</select></label>
        <label>Distance (yards)<input name="distance" type="number" min="0" max="2147483647" step="1" defaultValue={film.distance ?? ""} /></label>
        {callFields.map(([key, label]) => <label key={key}>{label}<input name={key} maxLength={120} defaultValue={film[key]} list={`play-${key}-suggestions`} />
          <datalist id={`play-${key}-suggestions`}>{[...new Set(films.map(item => item[key]).filter(Boolean))].sort().map(value => <option key={value} value={value} />)}</datalist>
        </label>)}
        <label>Tags (comma-separated)<input name="tags" defaultValue={film.tags.join(", ")} /><small>Up to 20 tags, 40 characters each.</small></label>
        <label className="playCommentField">Comment<textarea name="comment" rows={2} maxLength={4000} defaultValue={film.comment} /></label>
      </div>
      <div className="playMetadataActions"><button className="primary" type="submit">Save play information</button><button className="secondary" type="button" onClick={onCancel}>Cancel</button></div>
    </fieldset>
  </form>;
}
