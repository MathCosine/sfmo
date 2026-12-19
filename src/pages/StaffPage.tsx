import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSearchParams } from 'react-router-dom';
import type { Session } from '@supabase/supabase-js';
import { SeoHead } from '../components/SeoHead';
import { links, sfmo2027, type Division } from '../lib/config';
import { sendConfirmation, sendTestEmail } from '../lib/registration';
import { isSupabaseConfigured, readErrorMessage, supabase } from '../lib/supabase';
import { downloadWaiverPdf, resendWaiverLink, sendMergeNotice, sendMoveNotice, waiverSigningLink } from '../lib/waiver';
import {
  SLOT_CAP,
  STATUS_LABEL,
  escapeHtml,
  freeSlots,
  hasRoom,
  isLive,
  noteLine,
  searchText,
  toCsv,
  uniq,
  waiverCounts,
  withNote,
  type MemberInput,
  type NeedsFilter,
  type RosterMember,
  type RosterRow,
  type Settings,
  type TeamPatch,
} from './staff/model';
import { TeamEditor, type EditorActions, type MoveTarget } from './staff/TeamEditor';
import { TeamList, type DivisionCounts } from './staff/TeamList';

function SignIn({ onSignedIn }: { onSignedIn: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!supabase) return;
    setBusy(true);
    setError(null);
    const { error: signInError } = await supabase.auth.signInWithPassword({ email, password });
    setBusy(false);
    if (signInError) {
      setError(readErrorMessage(signInError, 'Sign in failed.'));
      return;
    }
    onSignedIn();
  }

  return (
    <form className="panel staff-signin" onSubmit={onSubmit}>
      <p className="eyebrow">Staff only</p>
      <h2>Sign in</h2>
      <p className="lede">
        Staff accounts are created by an admin in Supabase. If you should have access and do not,
        ask in the organisers channel.
      </p>

      <div className="field">
        <label className="field__label" htmlFor="staff-email">
          Email
        </label>
        <input
          id="staff-email"
          className="input"
          type="email"
          required
          autoComplete="username"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
      </div>
      <div className="field">
        <label className="field__label" htmlFor="staff-password">
          Password
        </label>
        <input
          id="staff-password"
          className="input"
          type="password"
          required
          autoComplete="current-password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
      </div>

      {error && (
        <div className="notice notice--warn">
          <div>
            <p className="notice__title">Could not sign in</p>
            <p className="notice__body">{error}</p>
          </div>
        </div>
      )}

      <button type="submit" className="btn btn--primary btn--lg" disabled={busy}>
        {busy ? 'Signing in…' : 'Sign in'}
      </button>
    </form>
  );
}

function Dashboard({ session }: { session: Session }) {
  const [rows, setRows] = useState<RosterRow[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [divisionFilter, setDivisionFilter] = useState<'all' | Division>('all');
  const [needsFilter, setNeedsFilter] = useState<NeedsFilter>('all');
  /** Key of the waiver action in flight, e.g. "pdf:07A". */
  const [waiverBusy, setWaiverBusy] = useState<string | null>(null);
  /** Only admins may delete a team (the database enforces it too). */
  const [isAdmin, setIsAdmin] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [merging, setMerging] = useState(false);
  const [saving, setSaving] = useState(false);
  const [sending, setSending] = useState(false);
  /** Progress of "Email waiver reminders", e.g. "4/12". */
  const [reminding, setReminding] = useState<string | null>(null);
  const [remindTo, setRemindTo] = useState<'guardian' | 'student' | 'both'>('guardian');
  const [toast, setToast] = useState<string | null>(null);
  const [testEmail, setTestEmail] = useState<{ busy: boolean; sent?: boolean; message?: string }>({
    busy: false,
  });
  const [params, setParams] = useSearchParams();
  const workspaceRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void supabase?.rpc('is_admin').then(({ data }) => setIsAdmin(data === true));
  }, []);

  async function runTestEmail() {
    setTestEmail({ busy: true });
    setTestEmail({ busy: false, ...(await sendTestEmail()) });
  }

  /**
   * Reloads everything. It never clears an error: an action that failed and
   * then reloads must leave its message up until staff dismiss it.
   */
  const load = useCallback(async () => {
    if (!supabase) return;
    const [rosterResult, settingsResult] = await Promise.all([
      supabase.from('team_roster').select('*').order('created_at', { ascending: false }),
      supabase
        .from('site_settings')
        .select('registration_open, registration_opens_at, registration_closes_at, max_team_size, announcement')
        .eq('id', 1)
        .maybeSingle(),
    ]);

    if (rosterResult.error) {
      setError(
        readErrorMessage(rosterResult.error, 'Could not load registrations. Your account may not be in the staff list yet.'),
      );
    } else {
      setRows((rosterResult.data ?? []) as RosterRow[]);
    }
    if (settingsResult.data) setSettings(settingsResult.data as Settings);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  /** One status line at a time; a new message restarts the clock. */
  const toastTimer = useRef<number | undefined>(undefined);
  function flash(message: string | null, ms = Math.max(3500, (message?.length ?? 0) * 60)) {
    window.clearTimeout(toastTimer.current);
    setToast(message);
    if (message) toastTimer.current = window.setTimeout(() => setToast(null), ms);
  }
  function fail(message: string) {
    flash(null);
    setError(message);
  }

  /* ------------------------------------------------------------ selection */

  const selectedCode = params.get('team');
  const selected = rows.find((row) => row.team_code === selectedCode) ?? null;

  function select(row: RosterRow) {
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.set('team', row.team_code);
        return next;
      },
      { replace: true },
    );
    // On a phone the editor replaces the list, so start it at the top.
    if (window.matchMedia('(max-width: 900px)').matches) {
      requestAnimationFrame(() => workspaceRef.current?.scrollIntoView({ block: 'start' }));
    }
  }

  function clearSelection() {
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete('team');
        return next;
      },
      { replace: true },
    );
  }

  /* -------------------------------------------------------------- filters */

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return rows.filter((row) => {
      if (statusFilter !== 'all' && row.status !== statusFilter) return false;
      if (divisionFilter !== 'all' && row.division !== divisionFilter) return false;
      if (needsFilter === 'waivers' && !(isLive(row) && waiverCounts(row).signed < row.members.length)) {
        return false;
      }
      if (needsFilter === 'merge' && !(isLive(row) && row.open_to_merge && hasRoom(row))) {
        return false;
      }
      return !needle || searchText(row).includes(needle);
    });
  }, [rows, query, statusFilter, divisionFilter, needsFilter]);

  /** Live (non-cancelled) teams and competitors per division, for the tabs. */
  const divisionCounts = useMemo<DivisionCounts>(() => {
    const live = rows.filter(isLive);
    const count = (match: (row: RosterRow) => boolean) => {
      const teams = live.filter(match);
      return { teams: teams.length, competitors: teams.reduce((total, row) => total + row.members.length, 0) };
    };
    return {
      all: count(() => true),
      in_person: count((row) => row.division === 'in_person'),
      online: count((row) => row.division === 'online'),
    };
  }, [rows]);

  const summary = useMemo(() => {
    const live = rows.filter(isLive);
    const pledged = live.filter((row) => (row.donation_pledge ?? 0) > 0);
    return {
      competitors: live.reduce((sum, row) => sum + row.members.length, 0),
      confirmed: rows.filter((row) => row.status === 'confirmed').length,
      pending: rows.filter((row) => row.status === 'pending').length,
      signed: live.reduce((sum, row) => sum + waiverCounts(row).signed, 0),
      openToMerge: live.filter((row) => row.open_to_merge && hasRoom(row)).length,
      pledgedTeams: pledged.length,
      pledged: pledged.reduce((sum, row) => sum + (row.donation_pledge ?? 0), 0),
      received: live.filter((row) => row.donation_received).length,
    };
  }, [rows]);

  /* ------------------------------------------------------------ team edits */

  async function updateStatus(row: RosterRow, status: string) {
    if (!supabase) return;
    const { error: updateError } = await supabase.from('teams').update({ status }).eq('id', row.id);
    if (updateError) {
      fail(readErrorMessage(updateError, 'Could not update that team.'));
      return;
    }
    setRows((current) => current.map((other) => (other.id === row.id ? { ...other, status } : other)));
    flash(`Team ${row.team_code} is now ${STATUS_LABEL[status]?.toLowerCase() ?? status}.`);
  }

  /** Ticks at once (it is used at a busy check-in desk) and rolls back on failure. */
  async function setReceived(row: RosterRow, received: boolean) {
    if (!supabase) return;
    const mark = (value: boolean) =>
      setRows((current) => current.map((other) => (other.id === row.id ? { ...other, donation_received: value } : other)));
    mark(received);
    const { error: updateError } = await supabase.from('teams').update({ donation_received: received }).eq('id', row.id);
    if (updateError) {
      mark(!received);
      fail(readErrorMessage(updateError, 'Could not update that donation.'));
    }
  }

  /**
   * The Edge Function only ever sends a team's confirmation once, so a resend
   * first clears the stamp, then asks for it again.
   */
  async function resendConfirmation(row: RosterRow) {
    if (!supabase) return;
    if (row.confirmation_sent_at && !window.confirm(`Send Team ${row.team_code}'s confirmation emails again?`)) {
      return;
    }
    setSending(true);
    const { error: clearError } = await supabase.from('teams').update({ confirmation_sent_at: null }).eq('id', row.id);
    const sent = !clearError && (await sendConfirmation(row.team_code, row.contact_email));
    setSending(false);
    await load();
    if (!sent) {
      fail(
        'Could not send that confirmation. Check the send-confirmation function and its secrets in Supabase (see supabase/README.md).',
      );
      return;
    }
    flash(`Confirmation sent to Team ${row.team_code}.`);
  }

  /**
   * Appends a dated line to a team's staff notes, so the team keeps a record
   * of what staff changed. Reads the notes fresh first, so a note another
   * staff member just wrote is never overwritten.
   */
  async function addNote(teamId: string, text: string, extra: TeamPatch = {}) {
    if (!supabase) return;
    const { data } = await supabase.from('teams').select('staff_notes').eq('id', teamId).maybeSingle();
    await supabase
      .from('teams')
      .update({ staff_notes: withNote((data?.staff_notes as string | null) ?? null, noteLine(text)), ...extra })
      .eq('id', teamId);
  }

  async function saveTeam(row: RosterRow, patch: TeamPatch): Promise<boolean> {
    if (!supabase) return false;
    setSaving(true);
    const { data, error: saveError } = await supabase.from('teams').update(patch).eq('id', row.id).select('id');
    setSaving(false);
    if (saveError || !data?.length) {
      fail(readErrorMessage(saveError, `Could not save team ${row.team_code}. Refresh and try again.`));
      return false;
    }
    await load();
    flash(`Saved team ${row.team_code}.`);
    return true;
  }

  /**
   * Saves a competitor's details. A corrected parent email also fixes any
   * teammate still waiting to sign under the same old address (one link
   * covers them all), then offers to send the link to the new one.
   */
  async function saveMember(row: RosterRow, member: RosterMember, input: MemberInput): Promise<boolean> {
    if (!supabase || !member.waiver_token) return false;
    const before = member.guardian_email?.trim().toLowerCase() ?? '';
    const after = input.guardian_email?.trim().toLowerCase() ?? '';
    const guardianChanged = before !== after;
    const siblings =
      guardianChanged && before
        ? row.members.filter(
            (other) =>
              other.waiver_token &&
              other.waiver_token !== member.waiver_token &&
              !other.waiver_signed_at &&
              (other.guardian_email ?? '').trim().toLowerCase() === before,
          )
        : [];

    setSaving(true);
    const { data, error: saveError } = await supabase
      .from('team_members')
      .update(input)
      .eq('waiver_token', member.waiver_token)
      .select('waiver_token');
    if (!saveError && data?.length && siblings.length && input.guardian_email) {
      await supabase
        .from('team_members')
        .update({ guardian_email: input.guardian_email })
        .in(
          'waiver_token',
          siblings.map((other) => other.waiver_token!),
        );
    }
    setSaving(false);
    if (saveError || !data?.length) {
      fail(readErrorMessage(saveError, `Could not save ${member.competitor_id}.`));
      return false;
    }
    await load();
    const also = siblings.length
      ? ` ${siblings.map((other) => other.competitor_id).join(' and ')} had the same parent email, so ${siblings.length === 1 ? 'it was' : 'they were'} updated too.`
      : '';
    if (guardianChanged && input.guardian_email && !member.waiver_signed_at) {
      if (window.confirm(`Saved ${member.competitor_id}. Email the waiver link to ${input.guardian_email} now?`)) {
        setWaiverBusy(`mail-guardian:${member.competitor_id}`);
        const result = await resendWaiverLink(member.waiver_token);
        setWaiverBusy(null);
        if (!result.sent) {
          fail(`Saved ${member.competitor_id}, but could not send the link: ${result.message}`);
          return true;
        }
        flash(`Saved ${member.competitor_id}. ${result.message}${also}`);
        return true;
      }
    }
    flash(`Saved ${member.competitor_id} ${input.full_name}.${also}`);
    return true;
  }

  async function addMember(row: RosterRow, input: MemberInput, emailParent: boolean): Promise<boolean> {
    if (!supabase) return false;
    const slot = freeSlots(row)[0];
    if (!slot) {
      fail(`Team ${row.team_code} is full.`);
      return false;
    }
    setSaving(true);
    const { data, error: insertError } = await supabase
      .from('team_members')
      .insert({ team_id: row.id, slot, ...input })
      .select('competitor_id, waiver_token')
      .single();
    setSaving(false);
    if (insertError || !data) {
      fail(
        insertError?.code === '23505'
          ? `Someone just changed team ${row.team_code}. Refresh and try again.`
          : readErrorMessage(insertError, `Could not add them to team ${row.team_code}.`),
      );
      return false;
    }
    const added = data as { competitor_id: string; waiver_token: string };
    const nowFull = row.members.length + 1 >= SLOT_CAP;
    await addNote(row.id, `Staff added ${added.competitor_id} ${input.full_name}.`, nowFull ? { open_to_merge: false } : {});
    let mailed = '';
    if (emailParent && input.guardian_email) {
      const result = await resendWaiverLink(added.waiver_token);
      mailed = result.sent ? ` ${result.message}` : ` The waiver email failed (${result.message}); use Email parent to try again.`;
    }
    await load();
    flash(`Added ${added.competitor_id} ${input.full_name}.${mailed}`);
    return true;
  }

  /**
   * Moves one competitor to another team (or a new one). Their row keeps its
   * waiver token and signature; the database gives them the new ID. The team
   * they registered with is remembered, as a combine does.
   */
  async function moveMember(row: RosterRow, member: RosterMember, target: MoveTarget, notify: boolean): Promise<boolean> {
    if (!supabase || !member.waiver_token) return false;
    setSaving(true);
    let into: { id: string; team_code: string; slot: string };
    if (target.kind === 'new') {
      const { data: created, error: createError } = await supabase
        .from('teams')
        .insert({
          team_name: target.team_name,
          contact_name: target.contact_name,
          contact_email: target.contact_email,
          division: row.division,
          school: row.school,
          city: row.city,
          state_region: row.state_region,
          country: row.country,
          distance_attested: row.distance_attested,
          staff_notes: noteLine(`Created by staff for ${member.full_name}, from team ${row.team_code}.`),
        })
        .select('id, team_code')
        .single();
      if (createError || !created) {
        setSaving(false);
        fail(readErrorMessage(createError, 'Could not create the new team.'));
        return false;
      }
      into = { ...(created as { id: string; team_code: string }), slot: 'A' };
    } else {
      const slot = freeSlots(target.team)[0];
      if (!slot) {
        setSaving(false);
        fail(`Team ${target.team.team_code} is full.`);
        return false;
      }
      into = { id: target.team.id, team_code: target.team.team_code, slot };
    }

    const original =
      member.original_team_code == null
        ? { original_team_id: row.id }
        : member.original_team_code === into.team_code
          ? { original_team_id: null }
          : {};
    const { data, error: moveError } = await supabase
      .from('team_members')
      .update({ team_id: into.id, slot: into.slot, ...original })
      .eq('waiver_token', member.waiver_token)
      .select('competitor_id');
    setSaving(false);
    if (moveError || !data?.length) {
      fail(
        moveError?.code === '23505'
          ? `Someone just changed team ${into.team_code}. Refresh and try again.`
          : readErrorMessage(
              moveError,
              `Could not move ${member.competitor_id}.${target.kind === 'new' ? ` Team ${into.team_code} was created empty; delete or cancel it.` : ''}`,
            ),
      );
      await load();
      return false;
    }
    const newId = (data[0] as { competitor_id: string }).competitor_id;
    await Promise.all([
      addNote(row.id, `Moved ${member.competitor_id} ${member.full_name} to team ${into.team_code} (now ${newId}).`),
      addNote(
        into.id,
        `${newId} ${member.full_name} moved in from team ${row.team_code} (was ${member.competitor_id}).`,
        target.kind === 'team' && target.team.members.length + 1 >= SLOT_CAP ? { open_to_merge: false } : {},
      ),
    ]);
    const notice = notify ? await sendMoveNotice(member.waiver_token, member.competitor_id) : null;
    await load();
    const emptied = row.members.length === 1 ? ` Team ${row.team_code} has nobody left; cancel it if it is no longer needed.` : '';
    const moved = `Moved ${member.full_name} to team ${into.team_code}: ${member.competitor_id} is now ${newId}.`;
    if (notice && !notice.sent) {
      fail(
        `${moved} The email to their family did not go out, so let them know yourself. ${
          notice.stale
            ? 'The email function in Supabase is out of date: paste the new supabase/functions/send-confirmation/index.ts into the Supabase dashboard and deploy it.'
            : notice.message
        }${emptied}`,
      );
      return true;
    }
    flash(`${moved} ${notice ? notice.message : 'Let them know.'}${emptied}`);
    return true;
  }

  /**
   * Combines two teams. The database moves the competitors to free letters
   * on the target and cancels the source; then both teams' contacts (and
   * coaches) are emailed the new IDs.
   */
  async function merge(from: RosterRow, into: RosterRow) {
    if (!supabase) return;
    const free = freeSlots(into);
    const moves = from.members
      .slice()
      .sort((a, b) => a.slot.localeCompare(b.slot))
      .map((member, index) => `  ${member.competitor_id} ${member.full_name} → ${into.team_code}${free[index]}`)
      .join('\n');
    if (
      !window.confirm(
        `Combine team ${from.team_code} (${from.team_name}) into team ${into.team_code} (${into.team_name})?\n\n${moves}\n\nTeam ${from.team_code} will be marked cancelled and "combined into ${into.team_code}". Signed waivers move with each competitor. Both teams' contacts will be emailed the new IDs.`,
      )
    ) {
      return;
    }
    setMerging(true);
    const { error: mergeError } = await supabase.rpc('merge_teams', { p_from: from.id, p_into: into.id });
    if (mergeError) {
      setMerging(false);
      fail(readErrorMessage(mergeError, 'Could not combine those teams.'));
      return;
    }
    const notice = await sendMergeNotice(from.team_code);
    setMerging(false);
    await load();
    select(into);
    if (notice.sent) flash(`Combined ${from.team_code} into ${into.team_code}. ${notice.message}`);
    else {
      fail(
        `Combined ${from.team_code} into ${into.team_code}, but the emails failed: ${notice.message} Email both teams the new IDs yourself.`,
      );
    }
  }

  /** Removes one competitor from a team (a duplicate or a joke entry). */
  async function removeMember(row: RosterRow, member: RosterMember) {
    if (!supabase || !member.waiver_token) return;
    if (
      !window.confirm(
        `Remove ${member.competitor_id} ${member.full_name} from team ${row.team_code}? Their waiver goes too. This cannot be undone.`,
      )
    ) {
      return;
    }
    const { data, error: removeError } = await supabase
      .from('team_members')
      .delete()
      .eq('waiver_token', member.waiver_token)
      .select('waiver_token');
    if (removeError || !data?.length) {
      fail(readErrorMessage(removeError, 'Could not remove that competitor.'));
      return;
    }
    await addNote(row.id, `Removed ${member.competitor_id} ${member.full_name}.`);
    await load();
    flash(`Removed ${member.competitor_id} ${member.full_name}.`);
  }

  /**
   * Deletes a team and its competitors for good. Admins only: row level
   * security silently skips the delete for anyone else, so the deleted rows
   * are read back to tell the two apart.
   */
  async function deleteTeam(row: RosterRow) {
    if (!supabase) return;
    const typed = window.prompt(
      `Delete team ${row.team_code} (${row.team_name}) and its ${row.members.length} competitor(s) for good? Their waivers go too. This cannot be undone.\n\nType ${row.team_code} to confirm.`,
    );
    if (typed === null) return;
    if (typed.trim() !== row.team_code) {
      fail(`Not deleted: you typed "${typed}", not ${row.team_code}.`);
      return;
    }
    setDeleting(true);
    const { data, error: deleteError } = await supabase.from('teams').delete().eq('id', row.id).select('id');
    setDeleting(false);
    if (deleteError) {
      fail(readErrorMessage(deleteError, 'Could not delete that team.'));
      return;
    }
    if (!data?.length) {
      fail('Only admins can delete teams. Ask an admin, or set its status to cancelled instead.');
      return;
    }
    clearSelection();
    setRows((current) => current.filter((other) => other.id !== row.id));
    flash(`Deleted team ${row.team_code} (${row.team_name}).`);
  }

  /* --------------------------------------------------------------- waivers */

  async function waiverPdf(member: RosterMember) {
    if (!member.waiver_token) return;
    setWaiverBusy(`pdf:${member.competitor_id}`);
    try {
      await downloadWaiverPdf(member.waiver_token, member.competitor_id);
    } catch (caught) {
      fail(caught instanceof Error ? caught.message : 'Could not download that waiver.');
    } finally {
      setWaiverBusy(null);
    }
  }

  /**
   * An older send-confirmation ignores "to: student" and emails the parent.
   * Catch that rather than report the student as emailed.
   */
  const STALE_FUNCTION =
    'That went to the parent, not the student: the email function in Supabase is out of date. Paste the new supabase/functions/send-confirmation/index.ts into the Supabase dashboard and deploy it.';
  const wentToStudent = (member: RosterMember, sentTo?: string) =>
    (sentTo ?? '').trim().toLowerCase() === (member.email ?? '').trim().toLowerCase();

  async function resendWaiver(member: RosterMember, to: 'guardian' | 'student' = 'guardian') {
    if (!member.waiver_token) return;
    const question =
      to === 'student'
        ? `Email ${member.full_name} at ${member.email} their waiver link?\n\nIt asks them to pass it to their parent or guardian (or sign it themself if 18 or older), and shows the parent email we have so they can tell us if it is wrong.`
        : `Email ${member.guardian_email ?? 'the parent or guardian'} the waiver link for ${member.full_name} again?`;
    if (!window.confirm(question)) return;
    setWaiverBusy(`mail-${to}:${member.competitor_id}`);
    const result = await resendWaiverLink(member.waiver_token, to);
    setWaiverBusy(null);
    if (result.sent && to === 'student' && !wentToStudent(member, result.to)) fail(STALE_FUNCTION);
    else if (result.sent) flash(result.message);
    else fail(`Could not send the waiver link: ${result.message}`);
  }

  /* ------------------------------------------------------------ bulk tools */

  async function toggleRegistration() {
    if (!supabase || !settings) return;
    const next = !settings.registration_open;
    const { error: updateError } = await supabase
      .from('site_settings')
      .update({ registration_open: next, updated_at: new Date().toISOString() })
      .eq('id', 1);
    if (updateError) {
      fail(readErrorMessage(updateError, 'Could not change the registration window.'));
      return;
    }
    setSettings({ ...settings, registration_open: next });
  }

  /** Saves the published sign-up deadline, so register_team() refuses late sign-ups too. */
  async function saveDeadline() {
    if (!supabase || !settings) return;
    const { data, error: updateError } = await supabase
      .from('site_settings')
      .update({ registration_closes_at: sfmo2027.registrationClosesAt, updated_at: new Date().toISOString() })
      .eq('id', 1)
      .select('registration_closes_at');
    if (updateError || !data?.length) {
      fail(readErrorMessage(updateError, 'Could not save the sign-up deadline.'));
      return;
    }
    setSettings({ ...settings, registration_closes_at: (data[0] as { registration_closes_at: string }).registration_closes_at });
    flash(`Saved: sign-ups close ${sfmo2027.registrationClosesLabel} at 11:59 PM Pacific.`);
  }

  /**
   * Clipboard writes need a user gesture and can still be refused (permissions,
   * insecure context), so fall back to a prompt the user can copy out of by
   * hand rather than silently doing nothing.
   */
  async function copy(label: string, values: string[]) {
    const text = values.join(', ');
    if (!text) {
      flash(`No ${label.toLowerCase()} to copy`);
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      flash(`Copied ${values.length} ${label.toLowerCase()}`);
    } catch {
      window.prompt(`Copy ${label} (${values.length}):`, text);
      flash(null);
    }
  }

  const competitorEmails = useMemo(() => uniq(filtered.flatMap((row) => row.members.map((member) => member.email))), [filtered]);
  const contactEmails = useMemo(() => uniq(filtered.flatMap((row) => [row.contact_email, row.coach_email])), [filtered]);
  const guardianEmails = useMemo(
    () => uniq(filtered.flatMap((row) => row.members.map((member) => member.guardian_email))),
    [filtered],
  );
  const unsignedGuardianEmails = useMemo(
    () =>
      uniq(
        filtered
          .filter(isLive)
          .flatMap((row) => row.members.filter((member) => !member.waiver_signed_at).map((member) => member.guardian_email)),
      ),
    [filtered],
  );

  /**
   * Reminders for waivers still to sign, in the teams in view. Parents: one
   * per address per team, as their link covers every competitor on the team
   * who named it. Students: one each, to their own email, skipped under
   * "both" when it is the same address as their parent's.
   */
  const reminderTargets = useMemo(() => {
    const jobs: Array<{ member: RosterMember; to: 'guardian' | 'student' }> = [];
    const seen = new Set<string>();
    for (const row of filtered.filter(isLive)) {
      for (const member of row.members) {
        if (member.waiver_signed_at || !member.waiver_token) continue;
        const guardian = member.guardian_email?.trim().toLowerCase() ?? '';
        const own = member.email?.trim().toLowerCase() ?? '';
        if (remindTo !== 'student' && guardian && !seen.has(`${row.id}|${guardian}`)) {
          seen.add(`${row.id}|${guardian}`);
          jobs.push({ member, to: 'guardian' });
        }
        if (remindTo !== 'guardian' && own.includes('@') && !(remindTo === 'both' && own === guardian)) {
          jobs.push({ member, to: 'student' });
        }
      }
    }
    return jobs;
  }, [filtered, remindTo]);

  async function sendAllReminders() {
    const targets = reminderTargets;
    if (targets.length === 0) return;
    const parents = targets.filter((job) => job.to === 'guardian').length;
    const students = targets.length - parents;
    const who = [parents && `${parents} parent(s) or guardian(s)`, students && `${students} student(s), asking them to pass it on`]
      .filter(Boolean)
      .join(' and ');
    if (
      !window.confirm(
        `Email the waiver link to ${who}, for waivers not signed yet in the teams in view?\n\nThat is ${targets.length} email(s). Mind your email service's daily limit (AgentMail's free plan sends 100 a day).`,
      )
    ) {
      return;
    }
    const failed: string[] = [];
    for (const [index, { member, to }] of targets.entries()) {
      setReminding(`${index + 1}/${targets.length}`);
      const result = await resendWaiverLink(member.waiver_token!, to);
      if (result.sent && to === 'student' && !wentToStudent(member, result.to)) {
        setReminding(null);
        fail(`Stopped after ${index + 1} of ${targets.length}. ${STALE_FUNCTION}`);
        return;
      }
      if (!result.sent) failed.push(`${member.competitor_id} ${to === 'student' ? 'student' : 'parent'} (${result.message})`);
    }
    setReminding(null);
    const sent = targets.length - failed.length;
    if (failed.length) fail(`Sent ${sent} of ${targets.length} reminders. Not sent: ${failed.join('; ')}`);
    else flash(`Sent ${sent} waiver reminder${sent === 1 ? '' : 's'}.`);
  }

  /** Bulk-set status on everything currently in view. */
  async function setAllStatus(status: string) {
    if (!supabase || filtered.length === 0) return;
    if (!window.confirm(`Set ${filtered.length} team(s) to "${status}"? This affects only the teams currently shown.`)) {
      return;
    }
    const ids = filtered.map((row) => row.id);
    const { error: bulkError } = await supabase.from('teams').update({ status }).in('id', ids);
    if (bulkError) {
      fail(readErrorMessage(bulkError, 'Bulk update failed.'));
      return;
    }
    setRows((current) => current.map((row) => (ids.includes(row.id) ? { ...row, status } : row)));
    flash(`Set ${ids.length} team(s) to ${status}.`);
  }

  /** A printable check-in sheet: one line per competitor, ID first. */
  function printCheckIn() {
    const lines = filtered
      .filter(isLive)
      .flatMap((row) =>
        row.members.map(
          (member) =>
            `<tr><td class="id">${escapeHtml(member.competitor_id)}</td><td>${escapeHtml(member.full_name)}</td><td>${escapeHtml(row.team_name)}</td><td>${escapeHtml(member.grade)}</td><td class="${member.waiver_signed_at ? 'ok' : 'missing'}">${member.waiver_signed_at ? 'Signed' : 'MISSING'}</td><td class="box"></td></tr>`,
        ),
      )
      .join('');
    const win = window.open('', '_blank');
    if (!win) {
      flash('Pop-up blocked — allow pop-ups to print');
      return;
    }
    win.document.write(
      `<!doctype html><title>SFMO 2027 check-in</title><style>
        body{font:13px/1.4 system-ui,sans-serif;margin:28px}
        h1{font-size:17px;margin:0 0 14px}
        table{border-collapse:collapse;width:100%}
        th,td{border:1px solid #333;padding:5px 7px;text-align:left}
        th{background:#f0c000}
        .id{font-family:ui-monospace,monospace;font-weight:700}
        .box{width:70px}
        .missing{font-weight:700;color:#b3261e}
        .ok{color:#2e6b2a}
      </style><h1>SFMO 2027 — check-in (${filtered.filter(isLive).length} teams)</h1>
      <table><thead><tr><th>ID</th><th>Name</th><th>Team</th><th>Grade</th><th>Waiver</th><th>Signed in</th></tr></thead>
      <tbody>${lines}</tbody></table>`,
    );
    win.document.close();
    win.print();
  }

  function downloadCsv() {
    const blob = new Blob([toCsv(filtered)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `sfmo-2027-registrations-${new Date().toISOString().slice(0, 10)}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  const actions: EditorActions = {
    select,
    updateStatus,
    setReceived,
    resendConfirmation,
    saveTeam,
    saveMember,
    addMember,
    moveMember,
    merge,
    removeMember,
    deleteTeam,
    waiverPdf,
    resendWaiver,
    copyLink: (member) => member.waiver_token && void copy('signing link', [waiverSigningLink(member.waiver_token)]),
    waiverRecorded: (message) => {
      flash(message);
      void load();
    },
  };

  return (
    <div className="staff">
      <div className="staff__bar">
        <div>
          <p className="eyebrow">Staff portal</p>
          <h1 className="staff__title">SFMO 2027 registrations</h1>
          <p className="staff__who mono">Signed in as {session.user.email}</p>
        </div>
        <div className="btn-row">
          <button
            type="button"
            className="btn"
            onClick={() => {
              setError(null);
              void load().then(() => flash('Up to date.'));
            }}
          >
            Refresh
          </button>
          <button type="button" className="btn btn--deep" onClick={downloadCsv}>
            Export CSV
          </button>
          <button type="button" className="btn" onClick={() => void supabase?.auth.signOut()}>
            Sign out
          </button>
        </div>
      </div>

      <div className="staff-summary">
        <div className="staff-summary__stats">
          <p className="stat-chip">
            <strong>{divisionCounts.all.teams}</strong> teams
          </p>
          <p className="stat-chip">
            <strong>{summary.competitors}</strong> competitors
          </p>
          <p className="stat-chip">
            <strong>{summary.confirmed}</strong> confirmed
          </p>
          <p className="stat-chip">
            <strong>{summary.pending}</strong> pending
          </p>
          <p className="stat-chip">
            <strong>
              {summary.signed}/{summary.competitors}
            </strong>{' '}
            waivers signed
          </p>
        </div>
        <p className="staff-summary__line">
          ${summary.pledged} pledged by {summary.pledgedTeams} team{summary.pledgedTeams === 1 ? '' : 's'} ·{' '}
          {summary.received} marked received · {summary.openToMerge} small team{summary.openToMerge === 1 ? '' : 's'} open
          to combining
        </p>
      </div>

      {settings && (() => {
        const deadline = settings.registration_closes_at ?? sfmo2027.registrationClosesAt;
        const pastDeadline = new Date() > new Date(deadline);
        const live = settings.registration_open && !pastDeadline;
        const saved =
          settings.registration_closes_at !== null &&
          new Date(settings.registration_closes_at).getTime() === new Date(sfmo2027.registrationClosesAt).getTime();
        return (
          <div className={`notice ${live ? 'notice--ok' : 'notice--warn'} staff__switch`}>
            <div>
              <p className="notice__title">
                Registration is {live ? 'OPEN' : pastDeadline && settings.registration_open ? 'CLOSED (deadline passed)' : 'CLOSED'}
              </p>
              <p className="notice__body">
                {settings.registration_opens_at && new Date(settings.registration_opens_at) > new Date()
                  ? `Scheduled to open ${new Date(settings.registration_opens_at).toLocaleString()}. `
                  : ''}
                Sign-ups close{' '}
                {saved || !settings.registration_closes_at
                  ? `${sfmo2027.registrationClosesLabel} at 11:59 PM Pacific`
                  : new Date(settings.registration_closes_at).toLocaleString()}
                .{' '}
                {saved
                  ? 'The database enforces it.'
                  : settings.registration_closes_at
                    ? `That is not the published deadline (${sfmo2027.registrationClosesLabel}).`
                    : 'The form closes itself then; save the deadline so the database refuses late sign-ups too.'}{' '}
                Teams of up to {settings.max_team_size}. The public form respects the switch immediately.
              </p>
            </div>
            <div className="btn-row">
              {!saved && (
                <button type="button" className="btn btn--kelp" onClick={() => void saveDeadline()}>
                  Save the {sfmo2027.registrationClosesLabel.replace(/^\w+, /, '').replace(/, \d{4}$/, '')} deadline
                </button>
              )}
              <button type="button" className="btn btn--primary" onClick={() => void toggleRegistration()}>
                {settings.registration_open ? 'Close registration' : 'Open registration'}
              </button>
            </div>
          </div>
        );
      })()}

      <details className="staff-bulk">
        <summary className="staff-bulk__summary">
          <span>Bulk tools</span>
          <span className="staff-bulk__scope mono">
            for the {filtered.length} team{filtered.length === 1 ? '' : 's'} in the list
          </span>
        </summary>
        <div className="staff-bulk__body">
          <div className="staff-bulk__group">
            <p className="staff-bulk__label label">Waivers</p>
            <div className="btn-row">
              <span className="staff__remind">
                <button
                  type="button"
                  className="btn btn--kelp btn--sm"
                  disabled={reminding !== null || reminderTargets.length === 0}
                  onClick={() => void sendAllReminders()}
                  title="Emails the signing link again for every waiver not signed yet in the teams in view"
                >
                  {reminding ? `Sending reminders… ${reminding}` : `Email waiver reminders (${reminderTargets.length})`}
                </button>
                <select
                  className="select select--inline"
                  aria-label="Send waiver reminders to"
                  value={remindTo}
                  disabled={reminding !== null}
                  onChange={(event) => setRemindTo(event.target.value as 'guardian' | 'student' | 'both')}
                >
                  <option value="guardian">to parents</option>
                  <option value="student">to students</option>
                  <option value="both">to parents and students</option>
                </select>
              </span>
              <button
                type="button"
                className="btn btn--sm"
                onClick={() => void copy('emails of guardians yet to sign', unsignedGuardianEmails)}
                title="Parents and guardians who still have a waiver to sign"
              >
                Copy unsigned-waiver emails ({unsignedGuardianEmails.length})
              </button>
            </div>
          </div>
          <div className="staff-bulk__group">
            <p className="staff-bulk__label label">Copy</p>
            <div className="btn-row">
              <button type="button" className="btn btn--sm" onClick={() => void copy('competitor emails', competitorEmails)}>
                Competitor emails ({competitorEmails.length})
              </button>
              <button type="button" className="btn btn--sm" onClick={() => void copy('contact emails', contactEmails)}>
                Contact emails ({contactEmails.length})
              </button>
              <button type="button" className="btn btn--sm" onClick={() => void copy('guardian emails', guardianEmails)}>
                Guardian emails ({guardianEmails.length})
              </button>
              <button
                type="button"
                className="btn btn--sm"
                onClick={() =>
                  void copy(
                    'competitor IDs',
                    filtered.flatMap((row) => row.members.map((member) => member.competitor_id)),
                  )
                }
              >
                Competitor IDs
              </button>
            </div>
          </div>
          <div className="staff-bulk__group">
            <p className="staff-bulk__label label">Other</p>
            <div className="btn-row">
              <button type="button" className="btn btn--sm" onClick={printCheckIn}>
                Print check-in sheet
              </button>
              <button type="button" className="btn btn--sm" onClick={() => void setAllStatus('confirmed')}>
                Confirm all in the list
              </button>
              <button
                type="button"
                className="btn btn--sm"
                disabled={testEmail.busy}
                onClick={() => void runTestEmail()}
                title="Sends sample copies of both confirmation emails to you only"
              >
                {testEmail.busy ? 'Sending…' : 'Send me a test email'}
              </button>
            </div>
            {testEmail.message && (
              <p className={`staff__copied mono ${testEmail.sent ? '' : 'staff__copied--warn'}`} role="status">
                {testEmail.sent ? '✓ ' : 'Test email failed: '}
                {testEmail.message}
              </p>
            )}
          </div>
        </div>
      </details>

      <div ref={workspaceRef} className={`workspace ${selected ? 'workspace--detail' : 'workspace--list'}`}>
        <TeamList
          rows={filtered}
          counts={divisionCounts}
          loading={loading}
          selectedId={selected?.id ?? null}
          onSelect={select}
          query={query}
          onQuery={setQuery}
          division={divisionFilter}
          onDivision={setDivisionFilter}
          status={statusFilter}
          onStatus={setStatusFilter}
          needs={needsFilter}
          onNeeds={setNeedsFilter}
        />
        <div className="workspace__main">
          {selected ? (
            <TeamEditor
              key={selected.id}
              row={selected}
              rows={rows}
              isAdmin={isAdmin}
              busy={{ waiver: waiverBusy, merging, deleting, sending, saving }}
              actions={actions}
              onBack={clearSelection}
            />
          ) : (
            <div className="workspace__empty">
              <p className="workspace__empty-title">
                {selectedCode && !loading ? `Team ${selectedCode} was not found` : 'Pick a team'}
              </p>
              <p>
                Choose a team in the list to see its competitors and change anything: add or move people, combine
                teams, fix emails and edit the team&apos;s details.
              </p>
            </div>
          )}
        </div>
      </div>

      {createPortal(
        <div className="staff-toasts">
          {error && (
            <div className="staff-toast staff-toast--warn" role="alert">
              <p>{error}</p>
              <button type="button" className="btn btn--xs" onClick={() => setError(null)}>
                Dismiss
              </button>
            </div>
          )}
          <div role="status" aria-live="polite">
            {toast && (
              <div className="staff-toast">
                <p>{toast}</p>
              </div>
            )}
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}

export function StaffPage() {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!supabase) {
      setReady(true);
      return;
    }
    void supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setReady(true);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next);
    });
    return () => listener.subscription.unsubscribe();
  }, []);

  return (
    <>
      <SeoHead
        title="Staff Portal — SFMO"
        description="Internal registration management for the San Francisco Math Initiative."
        noindex
      />

      <section className="section section--staff">
        <div className="wrap wrap--wide">
          {!isSupabaseConfigured ? (
            <div className="panel">
              <p className="eyebrow">Staff portal</p>
              <h1>Backend not connected</h1>
              <p className="lede">
                This build has no Supabase credentials, so there is nothing to sign in to. Set
                VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY and redeploy — see DEPLOY.md.
              </p>
              <p className="lede">
                Questions: <a href={`mailto:${links.email}`}>{links.email}</a>
              </p>
            </div>
          ) : !ready ? (
            <p className="loading label">Checking session…</p>
          ) : session ? (
            <Dashboard session={session} />
          ) : (
            <SignIn onSignedIn={() => undefined} />
          )}
        </div>
      </section>
    </>
  );
}
