import type { FontProject, ReviewThread } from "@ductus/shared";
import { useMemo, useState } from "react";
import { Disclosure } from "../components/Disclosure";
import { GlyphPicture } from "../components/GlyphPicture";
import { ListRow } from "../components/ListRow";
import { askUser } from "../lib/alert";
import { addNote, answerNote, deleteNote, lettersWithNotes, LONGEST_NOTE, openThreads, readAuthor, reopenNote, resolveNote, writeAuthor } from "../lib/reviews";
import { useStudio } from "../state/project-store";

const timeOf = (at: string) => {
  const time = new Date(at);
  return Number.isNaN(time.getTime()) ? "" : time.toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
};

interface WriteProps {
  label: string;
  placeholder: string;
  /** Nothing can be written without a name. */
  hasAuthor: boolean;
  onWrite: (text: string) => void;
}

function Write({ label, placeholder, hasAuthor, onWrite }: WriteProps) {
  const [text, setText] = useState("");
  const canWrite = hasAuthor && text.trim() !== "";
  const write = () => {
    if (!canWrite) return;
    onWrite(text);
    setText("");
  };
  return (
    <div className="ai-note-write">
      <textarea
        className="ai-form-input"
        rows={2}
        maxLength={LONGEST_NOTE}
        placeholder={placeholder}
        aria-label={placeholder}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) write();
        }}
      />
      <button type="button" className="ai-dialog-button" disabled={!canWrite} title={hasAuthor ? label : "Write your name first"} onClick={write}>
        {label}
      </button>
    </div>
  );
}

/** A remark with its answers. One that is settled shows its first line, until somebody opens it. */
function Thread({ thread, author, onChange, onDelete }: { thread: ReviewThread; author: string; onChange: (action: "resolve" | "reopen" | "answer", text?: string) => void; onDelete: () => void }) {
  const { comments, resolved } = thread;
  const [isAnswering, setAnswering] = useState(false);
  const [isShown, setShown] = useState(false);
  const first = comments[0];
  if (resolved && !isShown) {
    return (
      <button type="button" className="ai-note is-resolved" title="Show the whole note" onClick={() => setShown(true)}>
        <span className="ai-note-state">Resolved</span>
        <span className="ai-note-line">{first?.text}</span>
      </button>
    );
  }
  return (
    <section className={`ai-note ${resolved ? "is-resolved" : ""}`} aria-label={`Note by ${first?.author ?? "somebody"}`}>
      {comments.map(({ author: by, at, text }, i) => (
        <div key={i} className={i > 0 ? "ai-note-answer" : undefined}>
          <p className="ai-note-by">
            <strong>{by}</strong> <time dateTime={at}>{timeOf(at)}</time>
          </p>
          <p className="ai-note-text">{text}</p>
        </div>
      ))}
      {resolved && <p className="ai-note-by">{`Resolved by ${resolved.author}, ${timeOf(resolved.at)}`}</p>}
      <div className="ai-note-tools">
        <button type="button" className="ai-warning-link" onClick={() => setAnswering(!isAnswering)}>
          Reply
        </button>
        <button type="button" className="ai-warning-link" disabled={!author && !resolved} onClick={() => onChange(resolved ? "reopen" : "resolve")}>
          {resolved ? "Reopen" : "Resolve"}
        </button>
        <button type="button" className="ai-warning-link" style={{ marginLeft: "auto" }} onClick={onDelete}>
          Delete
        </button>
      </div>
      {isAnswering && (
        <Write
          label="Send Reply"
          placeholder="Write a reply..."
          hasAuthor={author !== ""}
          onWrite={(text) => {
            onChange("answer", text);
            setAnswering(false);
          }}
        />
      )}
    </section>
  );
}

/** What the team says about the letter that is selected, and which other letters have open notes. */
export function NotesView({ onSelectGlyph }: { onSelectGlyph: (name: string) => void }) {
  const { state, dispatch } = useStudio();
  const { project, selectedGlyphName } = state;
  const glyph = project.glyphs[selectedGlyphName];
  const [author, setAuthor] = useState(readAuthor);
  const signed = author.trim();
  const others = useMemo(() => lettersWithNotes(project), [project.glyphs]);

  const commit = (next: FontProject, message: string) => dispatch({ type: "COMMIT_PROJECT", project: next, message });
  const threads = glyph?.reviews ?? [];
  const open = glyph ? openThreads(glyph).length : 0;
  const nameOf = (own: { character?: string | undefined; name: string }) => own.character?.trim() || own.name;

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", minWidth: 0, overflowY: "auto" }}>
      {!glyph ? (
        <p className="ai-empty-note">Select a letter to write a note about it.</p>
      ) : (
        <div className="ai-char-panel">
          <div className="ai-note-head">
            <GlyphPicture project={project} glyphName={glyph.name} height={34} />
            <span>{glyph.name}</span>
            <span className="ai-disclosure-note">{threads.length === 0 ? "No notes" : `${open} open, ${threads.length - open} resolved`}</span>
          </div>
          {[...threads].sort((a, b) => Number(Boolean(a.resolved)) - Number(Boolean(b.resolved))).map((thread) => (
            <Thread
              key={`${glyph.name} ${thread.id}`}
              thread={thread}
              author={signed}
              onChange={(action, text = "") => {
                if (action === "answer") commit(answerNote(project, glyph.name, thread.id, signed, text), `Replied to a note on ${nameOf(glyph)}`);
                else if (action === "resolve") commit(resolveNote(project, glyph.name, thread.id, signed), `Resolved a note on ${nameOf(glyph)}`);
                else commit(reopenNote(project, glyph.name, thread.id), `Reopened a note on ${nameOf(glyph)}`);
              }}
              onDelete={() => {
                void askUser("Delete This Note?", "It is deleted with all of its replies. A note that is settled can stay, and is only folded.").then((yes) => yes && commit(deleteNote(project, glyph.name, thread.id), `Deleted a note on ${nameOf(glyph)}`));
              }}
            />
          ))}
          <input
            type="text"
            className="ai-kern-val ai-note-author"
            title="Your name, under your notes"
            aria-label="Your Name"
            placeholder="Your name"
            maxLength={80}
            value={author}
            onChange={(e) => {
              setAuthor(e.target.value);
              writeAuthor(e.target.value.trim());
            }}
          />
          <Write key={glyph.name} label="Add Note" placeholder={`What about ${nameOf(glyph)}?`} hasAuthor={signed !== ""} onWrite={(text) => commit(addNote(project, glyph.name, signed, text), `Added a note to ${nameOf(glyph)}`)} />
          <p className="ai-parts-head">Notes are saved in the project file, for whoever opens it next. They are not sent anywhere, and no exported font has them.</p>
        </div>
      )}
      {others.length > 0 && (
        <Disclosure title="Open Notes" note={`${others.length} ${others.length === 1 ? "letter" : "letters"}`} isOpenAtFirst>
          <div role="listbox" aria-label="Letters with Open Notes" className="ai-note-letters">
            {others.map(({ glyph: own, open: count }, i) => (
              <ListRow key={own.name} selected={own.name === selectedGlyphName} focusable={i === 0} style={{ gridTemplateColumns: "28px minmax(0, 1fr) auto", padding: "0 10px" }} title={`Go to ${own.name}`} onClick={() => onSelectGlyph(own.name)}>
                <span>{nameOf(own)}</span>
                <span className="ai-term-label">{openThreads(own)[0]?.comments[0]?.text}</span>
                <span className="ai-anchor-place">{count}</span>
              </ListRow>
            ))}
          </div>
        </Disclosure>
      )}
    </div>
  );
}
