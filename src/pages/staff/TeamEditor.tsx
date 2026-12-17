import { useState } from 'react';
import { PixelIcon } from '../../components/PixelIcon';
import { DIVISIONS, type Division } from '../../lib/config';
import { recordEmailedWaiver, type SignerRole } from '../../lib/waiver';
import {
  SLOT_CAP,
  STATUSES,
  STATUS_LABEL,
  blankToNull,
  divisionLabel,
  freeSlots,
  hasRoom,
  isEmail,
  isLive,
  pledgeLabel,
  signedLabel,
  todayInput,
  waiverCounts,
  type MemberInput,
  type RosterMember,
  type RosterRow,
  type TeamPatch,
} from './model';

export type MoveTarget =
  | { kind: 'team'; team: RosterRow }
  | { kind: 'new'; team_name: string; contact_name: string; contact_email: string };

/** Everything the editor can ask the dashboard to do. Each resolves once the data is reloaded. */
export type EditorActions = {
  select: (row: RosterRow) => void;
  updateStatus: (row: RosterRow, status: string) => Promise<void>;
  setReceived: (row: RosterRow, received: boolean) => Promise<void>;
  resendConfirmation: (row: RosterRow) => Promise<void>;
  saveTeam: (row: RosterRow, patch: TeamPatch) => Promise<boolean>;
  saveMember: (row: RosterRow, member: RosterMember, input: MemberInput) => Promise<boolean>;
  addMember: (row: RosterRow, input: MemberInput, emailParent: boolean) => Promise<boolean>;
  /** notify: email the competitor's family their new team and ID. */
  moveMember: (row: RosterRow, member: RosterMember, target: MoveTarget, notify: boolean) => Promise<boolean>;
  merge: (from: RosterRow, into: RosterRow) => Promise<void>;
  removeMember: (row: RosterRow, member: RosterMember) => Promise<void>;
  deleteTeam: (row: RosterRow) => Promise<void>;
  waiverPdf: (member: RosterMember) => Promise<void>;
  resendWaiver: (member: RosterMember, to?: 'guardian' | 'student') => Promise<void>;
  copyLink: (member: RosterMember) => void;
  waiverRecorded: (message: string) => void;
};

export type EditorBusy = {
  /** Key of the waiver action in flight, e.g. "pdf:07A". */
  waiver: string | null;
  merging: boolean;
  deleting: boolean;
  sending: boolean;
  saving: boolean;
};

type Props = {
  row: RosterRow;
  rows: RosterRow[];
  isAdmin: boolean;
  busy: EditorBusy;
  actions: EditorActions;
  onBack: () => void;
};

type MemberPanel = { kind: 'edit' | 'move' | 'emailed'; id: string } | null;

/** The right pane: one team, everything staff can change about it. */
export function TeamEditor({ row, rows, isAdmin, busy, actions, onBack }: Props) {
  const [panel, setPanel] = useState<MemberPanel>(null);
  const [adding, setAdding] = useState(false);
  const [editingDetails, setEditingDetails] = useState(false);
  const live = isLive(row);
  const { signed, total } = waiverCounts(row);
  const toggle = (kind: 'edit' | 'move' | 'emailed', id: string) =>
    setPanel(panel?.kind === kind && panel.id === id ? null : { kind, id });

  return (
    <article className="editor" aria-labelledby="editor-name">
      <button type="button" className="btn btn--sm editor__back" onClick={onBack}>
        ← All teams
      </button>

      <header className="editor__head">
        <span className="editor__code pixel" aria-hidden="true">
          {row.team_code}
        </span>
        <div className="editor__heading">
          <p className="editor__kicker label">Team {row.team_code}</p>
          <h2 className="editor__name" id="editor-name">
            {row.team_name}
          </h2>
          <p className="editor__sub">
            {divisionLabel(row.division)} · {row.school || 'No school given'} · registered{' '}
            {new Date(row.created_at).toLocaleDateString()}
          </p>
        </div>
        <div className="field editor__status">
          <label className="field__label" htmlFor="editor-status">
            Status
          </label>
          <select
            id="editor-status"
            className={`select editor__status-select editor__status-select--${row.status}`}
            value={row.status}
            onChange={(event) => void actions.updateStatus(row, event.target.value)}
          >
            {STATUSES.map((status) => (
              <option value={status} key={status}>
                {STATUS_LABEL[status]}
              </option>
            ))}
          </select>
        </div>
      </header>

      {row.merged_into_code && (
        <div className="notice notice--info editor__notice">
          <div>
            <p className="notice__title">Combined into team {row.merged_into_code}</p>
            <p className="notice__body">Its competitors are on team {row.merged_into_code} now.</p>
          </div>
          {rows.some((other) => other.team_code === row.merged_into_code) && (
            <button
              type="button"
              className="btn btn--sm"
              onClick={() => {
                const into = rows.find((other) => other.team_code === row.merged_into_code);
                if (into) actions.select(into);
              }}
            >
              Open team {row.merged_into_code}
            </button>
          )}
        </div>
      )}

      {/* ---------------------------------------------------------------- Roster */}
      <section className="editor__section" aria-labelledby="editor-roster">
        <div className="editor__section-head">
          <h3 id="editor-roster">
            Competitors{' '}
            <span className="editor__tally mono">
              {row.members.length}/{SLOT_CAP}
            </span>
            {total > 0 && (
              <span className={`pill ${signed === total ? 'pill--ok' : 'pill--todo'}`}>
                {signed === total ? 'All waivers signed' : `${signed} of ${total} waivers signed`}
              </span>
            )}
          </h3>
          {live && hasRoom(row) && !adding && (
            <button type="button" className="btn btn--sm btn--kelp" onClick={() => setAdding(true)}>
              + Add a competitor
            </button>
          )}
        </div>

        {row.members.length === 0 && !adding && (
          <p className="editor__empty">
            {live ? 'No competitors on this team yet.' : 'No competitors on this team.'}
          </p>
        )}

        <ul className="competitor-list">
          {row.members.map((member) => (
            <MemberCard
              key={member.competitor_id}
              row={row}
              rows={rows}
              member={member}
              panel={panel?.id === member.competitor_id ? panel.kind : null}
              onToggle={(kind) => toggle(kind, member.competitor_id)}
              onClose={() => setPanel(null)}
              busy={busy}
              actions={actions}
            />
          ))}
        </ul>

        {adding && (
          <MemberForm
            title={`Add a competitor to team ${row.team_code}`}
            hint={`They become ${row.team_code}${freeSlots(row)[0] ?? ''}.`}
            submitLabel="Add competitor"
            offerEmail
            busy={busy.saving}
            onCancel={() => setAdding(false)}
            onSubmit={async (input, emailParent) => {
              if (await actions.addMember(row, input, emailParent)) setAdding(false);
            }}
          />
        )}
      </section>

      {/* -------------------------------------------------------------- Combine */}
      {live && <CombineBox row={row} rows={rows} busy={busy.merging} onMerge={actions.merge} />}

      {/* -------------------------------------------------------------- Details */}
      <section className="editor__section" aria-labelledby="editor-details">
        <div className="editor__section-head">
          <h3 id="editor-details">Team details</h3>
          {!editingDetails && (
            <button type="button" className="btn btn--sm" onClick={() => setEditingDetails(true)}>
              Edit details
            </button>
          )}
        </div>
        {editingDetails ? (
          <TeamDetailsForm
            row={row}
            busy={busy.saving}
            onCancel={() => setEditingDetails(false)}
            onSubmit={async (patch) => {
              if (await actions.saveTeam(row, patch)) setEditingDetails(false);
            }}
          />
        ) : (
          <TeamFacts row={row} busy={busy} actions={actions} />
        )}
      </section>

      {/* ---------------------------------------------------------------- Delete */}
      <section className="editor__section editor__danger" aria-labelledby="editor-danger">
        <h3 id="editor-danger">Delete</h3>
        <div className="editor__danger-row">
          <button
            type="button"
            className="btn btn--sm staff__danger"
            disabled={!isAdmin || busy.deleting}
            onClick={() => void actions.deleteTeam(row)}
          >
            {busy.deleting ? 'Deleting…' : 'Delete team'}
          </button>
          <p className="field__hint">
            {isAdmin
              ? 'Removes the team and its competitors for good. To keep a record instead, set its status to cancelled.'
              : 'Only admins can delete a team. To take it out of the count, set its status to cancelled.'}
          </p>
        </div>
      </section>
    </article>
  );
}

/* -------------------------------------------------------------------------- */

function MemberCard({
  row,
  rows,
  member,
  panel,
  onToggle,
  onClose,
  busy,
  actions,
}: {
  row: RosterRow;
  rows: RosterRow[];
  member: RosterMember;
  panel: 'edit' | 'move' | 'emailed' | null;
  onToggle: (kind: 'edit' | 'move' | 'emailed') => void;
  onClose: () => void;
  busy: EditorBusy;
  actions: EditorActions;
}) {
  const live = isLive(row);
  const id = member.competitor_id;
  const isSigned = Boolean(member.waiver_signed_at);
  const canEdit = Boolean(member.waiver_token);

  return (
    <li className={`competitor ${panel ? 'competitor--open' : ''}`}>
      <div className="competitor__top">
        <span className="competitor__id pixel">{id}</span>
        <div className="competitor__who">
          <p className="competitor__name">
            {member.full_name}
            {member.grade && <span className="competitor__grade"> · Grade {member.grade}</span>}
          </p>
          <p className="competitor__line">
            <span className="competitor__key">Student</span> {member.email || 'No email given'}
            {member.original_team_code && (
              <span className="competitor__moved"> · moved from team {member.original_team_code}</span>
            )}
          </p>
          <p className="competitor__line">
            <span className="competitor__key">Parent</span> {member.guardian_name || '—'}
            {member.guardian_email ? ` · ${member.guardian_email}` : ''}
          </p>
        </div>
        {canEdit && (
          <div className="competitor__actions">
            <button type="button" className="btn btn--sm" aria-expanded={panel === 'edit'} onClick={() => onToggle('edit')}>
              Edit
            </button>
            {live && (
              <button type="button" className="btn btn--sm" aria-expanded={panel === 'move'} onClick={() => onToggle('move')}>
                Move
              </button>
            )}
            <button
              type="button"
              className="btn btn--sm staff__danger"
              onClick={() => void actions.removeMember(row, member)}
              title="Remove this competitor from the team"
            >
              Remove
            </button>
          </div>
        )}
      </div>

      <div className={`competitor__waiver ${isSigned ? 'competitor__waiver--ok' : 'competitor__waiver--todo'}`}>
        <p className="competitor__waiver-text">
          {isSigned
            ? signedLabel(member)
            : member.waiver_token
              ? 'Waiver not signed yet'
              : 'Waiver signing not set up — re-run supabase/schema.sql'}
        </p>
        {member.waiver_token && (
          <div className="competitor__waiver-actions">
            {isSigned && (
              <button
                type="button"
                className="btn btn--xs"
                disabled={busy.waiver === `pdf:${id}`}
                onClick={() => void actions.waiverPdf(member)}
              >
                {busy.waiver === `pdf:${id}` ? 'Preparing…' : 'PDF'}
              </button>
            )}
            <button
              type="button"
              className="btn btn--xs"
              onClick={() => actions.copyLink(member)}
              title="The parent or guardian's private link. Anyone with it can sign, so only send it to them."
            >
              Copy link
            </button>
            {!isSigned && member.guardian_email && (
              <button
                type="button"
                className="btn btn--xs"
                disabled={busy.waiver === `mail-guardian:${id}`}
                onClick={() => void actions.resendWaiver(member)}
                title="Email the signing link to the parent or guardian"
              >
                {busy.waiver === `mail-guardian:${id}` ? 'Sending…' : 'Email parent'}
              </button>
            )}
            {!isSigned && member.email?.includes('@') && (
              <button
                type="button"
                className="btn btn--xs"
                disabled={busy.waiver === `mail-student:${id}`}
                onClick={() => void actions.resendWaiver(member, 'student')}
                title="Email the link to the competitor, to pass on to their parent (or sign if 18 or older)"
              >
                {busy.waiver === `mail-student:${id}` ? 'Sending…' : 'Email student'}
              </button>
            )}
            {!isSigned && live && (
              <button
                type="button"
                className="btn btn--xs"
                aria-expanded={panel === 'emailed'}
                onClick={() => onToggle('emailed')}
                title="They emailed us their agreement instead of signing online"
              >
                Got it by email
              </button>
            )}
          </div>
        )}
      </div>

      {panel === 'edit' && (
        <MemberForm
          title={`Edit ${id}`}
          initial={member}
          hint={
            isSigned
              ? 'Their waiver is signed. Changing the parent here does not change who signed it.'
              : 'Change the parent email and the waiver link can be sent to the new address. Teammates with the same old parent email are updated too.'
          }
          submitLabel="Save"
          busy={busy.saving}
          onCancel={onClose}
          onSubmit={async (input) => {
            if (await actions.saveMember(row, member, input)) onClose();
          }}
        />
      )}
      {panel === 'move' && (
        <MoveBox
          row={row}
          rows={rows}
          member={member}
          busy={busy.saving}
          onCancel={onClose}
          onMove={async (target, notify) => {
            if (await actions.moveMember(row, member, target, notify)) onClose();
          }}
        />
      )}
      {panel === 'emailed' && member.waiver_token && (
        <EmailedWaiverForm
          member={member}
          onCancel={onClose}
          onDone={(message) => {
            onClose();
            actions.waiverRecorded(message);
          }}
        />
      )}
    </li>
  );
}

/* -------------------------------------------------------------------------- */

function MemberForm({
  title,
  hint,
  initial,
  submitLabel,
  offerEmail = false,
  busy,
  onCancel,
  onSubmit,
}: {
  title: string;
  hint?: string;
  initial?: RosterMember;
  submitLabel: string;
  offerEmail?: boolean;
  busy: boolean;
  onCancel: () => void;
  onSubmit: (input: MemberInput, emailParent: boolean) => Promise<void>;
}) {
  const [name, setName] = useState(initial?.full_name ?? '');
  const [grade, setGrade] = useState(initial?.grade ?? '');
  const [email, setEmail] = useState(initial?.email ?? '');
  const [guardianName, setGuardianName] = useState(initial?.guardian_name ?? '');
  const [guardianEmail, setGuardianEmail] = useState(initial?.guardian_email ?? '');
  const [emailParent, setEmailParent] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);
  const key = initial?.competitor_id ?? 'new';

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (name.trim().length < 2) return setProblem('Enter the competitor’s full name.');
    if (email.trim() && !isEmail(email)) return setProblem(`"${email.trim()}" is not an email address.`);
    if (guardianEmail.trim() && !isEmail(guardianEmail)) {
      return setProblem(`"${guardianEmail.trim()}" is not an email address.`);
    }
    setProblem(null);
    void onSubmit(
      {
        full_name: name.trim(),
        grade: blankToNull(grade),
        email: blankToNull(email),
        guardian_name: blankToNull(guardianName),
        guardian_email: blankToNull(guardianEmail),
      },
      offerEmail && emailParent && Boolean(guardianEmail.trim()),
    );
  }

  return (
    <form className="editor-form" onSubmit={submit} noValidate>
      <p className="editor-form__title">{title}</p>
      {hint && <p className="field__hint">{hint}</p>}
      <div className="editor-form__grid">
        <Field id={`m-${key}-name`} label="Full name" required value={name} onChange={setName} />
        <Field id={`m-${key}-grade`} label="Grade" value={grade} onChange={setGrade} />
        <Field id={`m-${key}-email`} label="Student email" type="email" value={email} onChange={setEmail} />
        <Field id={`m-${key}-gname`} label="Parent or guardian" value={guardianName} onChange={setGuardianName} />
        <Field
          id={`m-${key}-gemail`}
          label="Parent or guardian email"
          type="email"
          value={guardianEmail}
          onChange={setGuardianEmail}
        />
      </div>
      {offerEmail && (
        <label className="checkbox">
          <input
            type="checkbox"
            checked={emailParent && Boolean(guardianEmail.trim())}
            disabled={!guardianEmail.trim()}
            onChange={(event) => setEmailParent(event.target.checked)}
          />
          <span>Email the parent or guardian their waiver link now</span>
        </label>
      )}
      {problem && <p className="field__hint field__hint--warn">{problem}</p>}
      <div className="btn-row">
        <button type="submit" className="btn btn--kelp btn--sm" disabled={busy}>
          {busy ? 'Saving…' : submitLabel}
        </button>
        <button type="button" className="btn btn--sm" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}

function Field({
  id,
  label,
  value,
  onChange,
  type = 'text',
  required = false,
  wide = false,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  type?: string;
  required?: boolean;
  wide?: boolean;
}) {
  return (
    <div className={`field ${wide ? 'editor-form__wide' : ''}`}>
      <label className="field__label" htmlFor={id}>
        {label}
        {required && <span aria-hidden="true"> *</span>}
      </label>
      <input
        id={id}
        className="input"
        type={type}
        required={required}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */

const NEW_TEAM = '__new';

/** Move one competitor to a team with room, or to a brand-new team. */
function MoveBox({
  row,
  rows,
  member,
  busy,
  onCancel,
  onMove,
}: {
  row: RosterRow;
  rows: RosterRow[];
  member: RosterMember;
  busy: boolean;
  onCancel: () => void;
  onMove: (target: MoveTarget, notify: boolean) => Promise<void>;
}) {
  const [choice, setChoice] = useState('');
  // Who the move email goes to: the parent, and the student if their address differs.
  const family = [member.guardian_email, member.email]
    .filter((address): address is string => isEmail(address ?? ''))
    .map((address) => address.trim())
    .filter((address, index, all) => all.findIndex((other) => other.toLowerCase() === address.toLowerCase()) === index);
  const [notify, setNotify] = useState(family.length > 0);
  const [teamName, setTeamName] = useState('');
  const [contactName, setContactName] = useState(row.contact_name ?? '');
  const [contactEmail, setContactEmail] = useState(row.contact_email ?? '');
  const [problem, setProblem] = useState<string | null>(null);
  const candidates = rows
    .filter((other) => other.id !== row.id && isLive(other) && hasRoom(other))
    .sort(
      (a, b) =>
        Number(b.division === row.division) - Number(a.division === row.division) ||
        a.team_code.localeCompare(b.team_code),
    );
  const target = candidates.find((other) => other.id === choice);
  const newId = target ? `${target.team_code}${freeSlots(target)[0]}` : choice === NEW_TEAM ? 'the new team’s A' : null;
  const id = `move-${member.competitor_id}`;

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (target) return void onMove({ kind: 'team', team: target }, notify);
    if (choice !== NEW_TEAM) return setProblem('Choose where to move them.');
    if (teamName.trim().length < 2) return setProblem('Give the new team a name.');
    if (contactName.trim().length < 2) return setProblem('Enter a contact name for the new team.');
    if (!isEmail(contactEmail)) return setProblem('Enter a contact email for the new team.');
    setProblem(null);
    void onMove(
      {
        kind: 'new',
        team_name: teamName.trim(),
        contact_name: contactName.trim(),
        contact_email: contactEmail.trim(),
      },
      notify,
    );
  }

  return (
    <form className="editor-form" onSubmit={submit} noValidate>
      <p className="editor-form__title">
        Move {member.competitor_id} {member.full_name}
      </p>
      <div className="field">
        <label className="field__label" htmlFor={id}>
          To
        </label>
        <select
          id={id}
          className="select"
          value={choice}
          onChange={(event) => {
            setChoice(event.target.value);
            setProblem(null);
          }}
        >
          <option value="">Choose a team…</option>
          {candidates.map((other) => (
            <option value={other.id} key={other.id}>
              {other.team_code} · {other.team_name} ({other.members.length}/{SLOT_CAP}, {divisionLabel(other.division)})
            </option>
          ))}
          <option value={NEW_TEAM}>A new team…</option>
        </select>
      </div>
      {choice === NEW_TEAM && (
        <div className="editor-form__grid">
          <Field id={`${id}-name`} label="New team name" required value={teamName} onChange={setTeamName} wide />
          <Field id={`${id}-cname`} label="Contact name" required value={contactName} onChange={setContactName} />
          <Field
            id={`${id}-cemail`}
            label="Contact email"
            type="email"
            required
            value={contactEmail}
            onChange={setContactEmail}
          />
        </div>
      )}
      {newId && (
        <p className="editor-form__preview mono">
          {member.competitor_id} {member.full_name} → {newId}
        </p>
      )}
      {target && target.division !== row.division && (
        <p className="field__hint field__hint--warn">
          Team {target.team_code} is {divisionLabel(target.division).toLowerCase()}; this competitor is
          on a {divisionLabel(row.division).toLowerCase()} team now.
        </p>
      )}
      <label className="checkbox">
        <input
          type="checkbox"
          checked={notify}
          disabled={family.length === 0}
          onChange={(event) => setNotify(event.target.checked)}
        />
        <span>
          {family.length
            ? `Email ${family.join(' and ')} their new team and ID`
            : 'No email on file for them or their parent, so let them know yourself'}
        </span>
      </label>
      <p className="field__hint">
        Their signed waiver (if any) moves with them. Their competitor ID changes{notify ? '.' : ', so let them know.'}
        {choice === NEW_TEAM && ` The new team is ${divisionLabel(row.division).toLowerCase()}, like this one.`}
      </p>
      {problem && <p className="field__hint field__hint--warn">{problem}</p>}
      <div className="btn-row">
        <button type="submit" className="btn btn--deep btn--sm" disabled={busy || !choice}>
          {busy ? 'Moving…' : 'Move'}
        </button>
        <button type="button" className="btn btn--sm" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/* -------------------------------------------------------------------------- */

/**
 * Combine two teams in the same division, either way round: move this team's
 * competitors into another, or bring another team's competitors in here.
 */
function CombineBox({
  row,
  rows,
  busy,
  onMerge,
}: {
  row: RosterRow;
  rows: RosterRow[];
  busy: boolean;
  onMerge: (from: RosterRow, into: RosterRow) => Promise<void>;
}) {
  const [direction, setDirection] = useState<'out' | 'in'>(row.members.length ? 'out' : 'in');
  const [choice, setChoice] = useState('');
  const fits = (other: RosterRow) => other.members.length + row.members.length <= SLOT_CAP;
  const candidates = rows
    .filter(
      (other) =>
        other.id !== row.id &&
        isLive(other) &&
        other.division === row.division &&
        fits(other) &&
        (direction === 'out' ? row.members.length > 0 : other.members.length > 0),
    )
    .sort(
      (a, b) =>
        Number(Boolean(b.open_to_merge)) - Number(Boolean(a.open_to_merge)) ||
        a.members.length - b.members.length ||
        a.team_code.localeCompare(b.team_code),
    );
  const other = candidates.find((candidate) => candidate.id === choice);

  return (
    <section className="editor__section" aria-labelledby="editor-combine">
      <div className="editor__section-head">
        <h3 id="editor-combine">
          <PixelIcon name="people" size={22} /> Combine teams
        </h3>
      </div>
      <div className="seg seg--wrap" role="radiogroup" aria-label="Which way">
        <button
          type="button"
          role="radio"
          aria-checked={direction === 'out'}
          className={`seg__btn ${direction === 'out' ? 'seg__btn--on' : ''}`}
          disabled={row.members.length === 0}
          onClick={() => {
            setDirection('out');
            setChoice('');
          }}
        >
          Move this team into another
        </button>
        <button
          type="button"
          role="radio"
          aria-checked={direction === 'in'}
          className={`seg__btn ${direction === 'in' ? 'seg__btn--on' : ''}`}
          disabled={!hasRoom(row)}
          onClick={() => {
            setDirection('in');
            setChoice('');
          }}
        >
          Bring another team in here
        </button>
      </div>
      {candidates.length === 0 ? (
        <p className="field__hint">
          {direction === 'out'
            ? `No other ${divisionLabel(row.division).toLowerCase()} team has room for ${row.members.length} more.`
            : `No other ${divisionLabel(row.division).toLowerCase()} team is small enough to fit in here.`}
        </p>
      ) : (
        <div className="editor-form editor-form--flat">
          <label className="field__label" htmlFor={`combine-${row.id}`}>
            {direction === 'out' ? `Move team ${row.team_code}'s competitors into` : `Bring in the competitors of`}
          </label>
          <div className="editor-form__inline">
            <select
              id={`combine-${row.id}`}
              className="select"
              value={other ? choice : ''}
              onChange={(event) => setChoice(event.target.value)}
            >
              <option value="">Choose a team…</option>
              {candidates.map((candidate) => (
                <option value={candidate.id} key={candidate.id}>
                  {candidate.team_code} · {candidate.team_name} ({candidate.members.length}/{SLOT_CAP}
                  {candidate.open_to_merge ? ', open to combining' : ''})
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn btn--deep btn--sm"
              disabled={!other || busy}
              onClick={() => other && void (direction === 'out' ? onMerge(row, other) : onMerge(other, row))}
            >
              {busy ? 'Combining…' : 'Combine'}
            </button>
          </div>
          <p className="field__hint">
            {direction === 'out'
              ? `Team ${row.team_code} is then cancelled and its competitors get new IDs on the chosen team.`
              : `The chosen team is then cancelled and its competitors get new IDs on team ${row.team_code}.`}{' '}
            Both teams&apos; contacts are emailed. Teams that asked to be combined are listed first.
          </p>
        </div>
      )}
    </section>
  );
}

/* -------------------------------------------------------------------------- */

function TeamFacts({ row, busy, actions }: { row: RosterRow; busy: EditorBusy; actions: EditorActions }) {
  const location = [row.city, row.state_region, row.country].filter(Boolean).join(', ');
  return (
    <dl className="facts editor__facts">
      <Fact term="Contact">
        {row.contact_name ?? '—'} · <a href={`mailto:${row.contact_email}`}>{row.contact_email}</a>
        {row.contact_phone ? ` · ${row.contact_phone}` : ''}
      </Fact>
      <Fact term="Coach">
        {row.coach_name || row.coach_email ? (
          <>
            {row.coach_name ?? '—'}
            {row.coach_email && (
              <>
                {' · '}
                <a href={`mailto:${row.coach_email}`}>{row.coach_email}</a>
              </>
            )}
          </>
        ) : (
          '—'
        )}
      </Fact>
      <Fact term="School">{row.school || '—'}</Fact>
      <Fact term="Location">{location || '—'}</Fact>
      <Fact term="Division">
        {divisionLabel(row.division)}
        {row.division === 'online' &&
          (row.distance_attested ? ' · distance rule attested' : ' · distance rule not attested')}
      </Fact>
      {isLive(row) && hasRoom(row) && (
        <Fact term="Combining">{row.open_to_merge ? 'Open to being combined' : 'Did not ask to be combined'}</Fact>
      )}
      <Fact term="Their notes">{row.notes || '—'}</Fact>
      <Fact term="Staff notes">
        <span className="staff__notes">{row.staff_notes || '—'}</span>
      </Fact>
      <Fact term="Media release">
        {row.media_release && row.media_release_signed_by
          ? `Signed by ${row.media_release_signed_by}${
              row.media_release_signed_at ? `, ${new Date(row.media_release_signed_at).toLocaleDateString()}` : ''
            }`
          : 'Not signed'}
      </Fact>
      <Fact term="Captain's waiver note">
        {row.liability_waiver && row.liability_waiver_signed_by
          ? `${row.liability_waiver_signed_by} acknowledged${
              row.liability_waiver_signed_at
                ? `, ${new Date(row.liability_waiver_signed_at).toLocaleDateString()}`
                : ''
            }`
          : '—'}
      </Fact>
      <Fact term="Donation">
        <span className="editor__inline">
          {pledgeLabel(row)}
          <label className="checkbox staff__received">
            <input
              type="checkbox"
              checked={row.donation_received}
              onChange={(event) => void actions.setReceived(row, event.target.checked)}
            />
            <span>Received</span>
          </label>
        </span>
      </Fact>
      <Fact term="Confirmation">
        <span className="editor__inline">
          {row.confirmation_sent_at ? `Emailed ${new Date(row.confirmation_sent_at).toLocaleString()}` : 'Not sent'}
          <button
            type="button"
            className="btn btn--xs"
            disabled={busy.sending}
            onClick={() => void actions.resendConfirmation(row)}
          >
            {busy.sending ? 'Sending…' : row.confirmation_sent_at ? 'Resend' : 'Send now'}
          </button>
        </span>
      </Fact>
    </dl>
  );
}

function Fact({ term, children }: { term: string; children: React.ReactNode }) {
  return (
    <div className="facts__row">
      <dt>{term}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function TeamDetailsForm({
  row,
  busy,
  onCancel,
  onSubmit,
}: {
  row: RosterRow;
  busy: boolean;
  onCancel: () => void;
  onSubmit: (patch: TeamPatch) => Promise<void>;
}) {
  const [form, setForm] = useState({
    team_name: row.team_name,
    division: (row.division ?? '') as Division | '',
    school: row.school ?? '',
    city: row.city ?? '',
    state_region: row.state_region ?? '',
    country: row.country ?? '',
    contact_name: row.contact_name ?? '',
    contact_email: row.contact_email ?? '',
    contact_phone: row.contact_phone ?? '',
    coach_name: row.coach_name ?? '',
    coach_email: row.coach_email ?? '',
    notes: row.notes ?? '',
    staff_notes: row.staff_notes ?? '',
    open_to_merge: Boolean(row.open_to_merge),
  });
  const [problem, setProblem] = useState<string | null>(null);
  const set = (key: keyof typeof form) => (value: string) => setForm((current) => ({ ...current, [key]: value }));
  const id = `team-${row.id}`;

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (form.team_name.trim().length < 2) return setProblem('The team needs a name.');
    if (form.contact_name.trim().length < 2) return setProblem('The team needs a contact name.');
    if (!isEmail(form.contact_email)) return setProblem('The contact email is not an email address.');
    if (form.coach_email.trim() && !isEmail(form.coach_email)) {
      return setProblem('The coach email is not an email address.');
    }
    setProblem(null);
    void onSubmit({
      team_name: form.team_name.trim(),
      division: form.division || null,
      school: blankToNull(form.school),
      city: blankToNull(form.city),
      state_region: blankToNull(form.state_region),
      country: blankToNull(form.country),
      contact_name: form.contact_name.trim(),
      contact_email: form.contact_email.trim(),
      contact_phone: blankToNull(form.contact_phone),
      coach_name: blankToNull(form.coach_name),
      coach_email: blankToNull(form.coach_email),
      notes: blankToNull(form.notes),
      staff_notes: blankToNull(form.staff_notes),
      open_to_merge: form.open_to_merge,
    });
  }

  return (
    <form className="editor-form editor-form--flat" onSubmit={submit} noValidate>
      <div className="editor-form__grid">
        <Field id={`${id}-name`} label="Team name" required value={form.team_name} onChange={set('team_name')} wide />
        <div className="field">
          <label className="field__label" htmlFor={`${id}-division`}>
            Division
          </label>
          <select
            id={`${id}-division`}
            className="select"
            value={form.division}
            onChange={(event) => set('division')(event.target.value)}
          >
            <option value="">Not set</option>
            {(Object.keys(DIVISIONS) as Division[]).map((key) => (
              <option value={key} key={key}>
                {DIVISIONS[key].label}
              </option>
            ))}
          </select>
        </div>
        <Field id={`${id}-school`} label="School" value={form.school} onChange={set('school')} />
        <Field id={`${id}-city`} label="City" value={form.city} onChange={set('city')} />
        <Field id={`${id}-state`} label="State or region" value={form.state_region} onChange={set('state_region')} />
        <Field id={`${id}-country`} label="Country" value={form.country} onChange={set('country')} />
        <Field id={`${id}-cname`} label="Contact name" required value={form.contact_name} onChange={set('contact_name')} />
        <Field
          id={`${id}-cemail`}
          label="Contact email"
          type="email"
          required
          value={form.contact_email}
          onChange={set('contact_email')}
        />
        <Field id={`${id}-cphone`} label="Contact phone" type="tel" value={form.contact_phone} onChange={set('contact_phone')} />
        <Field id={`${id}-coach`} label="Coach name" value={form.coach_name} onChange={set('coach_name')} />
        <Field id={`${id}-coachemail`} label="Coach email" type="email" value={form.coach_email} onChange={set('coach_email')} />
        <div className="field editor-form__wide">
          <label className="field__label" htmlFor={`${id}-notes`}>
            Their notes
          </label>
          <textarea id={`${id}-notes`} className="input" rows={2} value={form.notes} onChange={(event) => set('notes')(event.target.value)} />
        </div>
        <div className="field editor-form__wide">
          <label className="field__label" htmlFor={`${id}-staffnotes`}>
            Staff notes
          </label>
          <textarea
            id={`${id}-staffnotes`}
            className="input"
            rows={3}
            value={form.staff_notes}
            onChange={(event) => set('staff_notes')(event.target.value)}
          />
        </div>
      </div>
      <label className="checkbox">
        <input
          type="checkbox"
          checked={form.open_to_merge}
          onChange={(event) => setForm((current) => ({ ...current, open_to_merge: event.target.checked }))}
        />
        <span>Open to being combined with another team</span>
      </label>
      {problem && <p className="field__hint field__hint--warn">{problem}</p>}
      <div className="btn-row">
        <button type="submit" className="btn btn--kelp btn--sm" disabled={busy}>
          {busy ? 'Saving…' : 'Save details'}
        </button>
        <button type="button" className="btn btn--sm" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}

/* -------------------------------------------------------------------------- */

/**
 * A parent who could not use the link emailed their agreement instead.
 * Record it here; they are then emailed the signed PDF like anyone else.
 */
function EmailedWaiverForm({
  member,
  onCancel,
  onDone,
}: {
  member: RosterMember;
  onCancel: () => void;
  onDone: (message: string) => void;
}) {
  const [name, setName] = useState(member.guardian_name ?? '');
  const [role, setRole] = useState<SignerRole>('guardian');
  const [date, setDate] = useState(todayInput());
  const [kept, setKept] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = `emailed-${member.competitor_id}`;

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!member.waiver_token) return;
    setBusy(true);
    setError(null);
    try {
      // Today: the moment of recording. An earlier day: noon that day, here.
      const receivedAt = date === todayInput() ? new Date().toISOString() : new Date(`${date}T12:00:00`).toISOString();
      const { emailed } = await recordEmailedWaiver(member.waiver_token, { name, role, receivedAt });
      onDone(
        `Recorded ${member.competitor_id}'s waiver from their email.${
          emailed
            ? ` Emailed ${member.guardian_email ?? 'them'} the signed PDF.`
            : ' The PDF email did not go out; download it with PDF and send it yourself.'
        }`,
      );
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not record that waiver.');
      setBusy(false);
    }
  }

  return (
    <form className="editor-form staff__emailed" onSubmit={onSubmit}>
      <p className="editor-form__title">
        Record a waiver agreed by email for {member.competitor_id} {member.full_name}
      </p>
      <div className="editor-form__grid">
        <div className="field">
          <label className="field__label" htmlFor={`${id}-name`}>
            Name they signed with
          </label>
          <input
            id={`${id}-name`}
            className="input"
            required
            minLength={2}
            maxLength={120}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </div>
        <div className="field">
          <label className="field__label" htmlFor={`${id}-role`}>
            They are
          </label>
          <select id={`${id}-role`} className="select" value={role} onChange={(event) => setRole(event.target.value as SignerRole)}>
            <option value="guardian">Parent or guardian</option>
            <option value="self">The competitor (18+)</option>
          </select>
        </div>
        <div className="field">
          <label className="field__label" htmlFor={`${id}-date`}>
            Email received
          </label>
          <input
            id={`${id}-date`}
            className="input"
            type="date"
            required
            max={todayInput()}
            value={date}
            onChange={(event) => setDate(event.target.value)}
          />
        </div>
      </div>
      <label className="checkbox">
        <input type="checkbox" checked={kept} onChange={(event) => setKept(event.target.checked)} required />
        <span>
          Their email says they have read the SFMO 2027 waiver and agree to it for {member.full_name}, and it is kept
          in sfmathopen@gmail.com.
        </span>
      </label>
      {error && <p className="field__hint field__hint--warn">{error}</p>}
      <div className="btn-row">
        <button type="submit" className="btn btn--kelp btn--sm" disabled={busy}>
          {busy ? 'Recording…' : 'Record waiver'}
        </button>
        <button type="button" className="btn btn--sm" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </form>
  );
}
