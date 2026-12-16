/**
 * The staff portal's data shapes and pure helpers: no React, no network.
 * Rows come from the team_roster view (supabase/schema.sql).
 */
import { DIVISIONS, type Division } from '../../lib/config';
import type { DonationMethod } from '../../lib/registration';

export type RosterMember = {
  slot: string;
  competitor_id: string;
  full_name: string;
  email: string | null;
  grade: string | null;
  guardian_name: string | null;
  guardian_email: string | null;
  /** Absent until supabase/schema.sql has been re-run with waiver signing. */
  waiver_token?: string;
  waiver_signed_name?: string | null;
  waiver_signed_at?: string | null;
  waiver_signer_role?: 'guardian' | 'self' | null;
  /** 'email' when a staff member recorded an emailed agreement. */
  waiver_method?: 'online' | 'email' | null;
  waiver_recorded_by?: string | null;
  /** The team this competitor registered with, if staff moved them since. */
  original_team_code?: string | null;
};

export type RosterRow = {
  id: string;
  team_code: string;
  team_name: string;
  division: Division | null;
  school: string | null;
  city: string | null;
  state_region: string | null;
  country: string | null;
  contact_name: string | null;
  contact_email: string;
  contact_phone: string | null;
  coach_name: string | null;
  coach_email: string | null;
  notes: string | null;
  staff_notes: string | null;
  status: string;
  created_at: string;
  members: RosterMember[];
  distance_attested: boolean;
  media_release: boolean;
  media_release_signed_by: string | null;
  media_release_signed_at: string | null;
  liability_waiver: boolean;
  liability_waiver_signed_by: string | null;
  liability_waiver_signed_at: string | null;
  donation_pledge: number | null;
  donation_method: DonationMethod | null;
  donation_received: boolean;
  confirmation_sent_at: string | null;
  open_to_merge?: boolean;
  /** Set on a team staff combined into another (it is then cancelled). */
  merged_into_code?: string | null;
};

/** The team fields staff can edit in the details form. */
export type TeamPatch = Partial<
  Pick<
    RosterRow,
    | 'team_name'
    | 'division'
    | 'school'
    | 'city'
    | 'state_region'
    | 'country'
    | 'contact_name'
    | 'contact_email'
    | 'contact_phone'
    | 'coach_name'
    | 'coach_email'
    | 'notes'
    | 'staff_notes'
    | 'open_to_merge'
    | 'status'
  >
>;

/** The competitor fields staff can add or edit. */
export type MemberInput = {
  full_name: string;
  grade: string | null;
  email: string | null;
  guardian_name: string | null;
  guardian_email: string | null;
};

export type Settings = {
  registration_open: boolean;
  registration_opens_at: string | null;
  registration_closes_at: string | null;
  max_team_size: number;
  announcement: string | null;
};

/** A team's own size limit, whatever the settings say: answer sheets have four slots. */
export const SLOT_CAP = 4;
export const SLOTS = ['A', 'B', 'C', 'D'] as const;

export const STATUSES = ['pending', 'confirmed', 'waitlist', 'cancelled'] as const;

export type NeedsFilter = 'all' | 'waivers' | 'merge';

export const isLive = (row: RosterRow) => row.status !== 'cancelled';

/** Letters not yet used on a team, in order. */
export function freeSlots(row: RosterRow): string[] {
  const taken = new Set(row.members.map((member) => member.slot));
  return SLOTS.filter((letter) => !taken.has(letter));
}

export const hasRoom = (row: RosterRow) => row.members.length < SLOT_CAP;

export function waiverCounts(row: RosterRow) {
  const signed = row.members.filter((member) => member.waiver_signed_at).length;
  return { signed, total: row.members.length };
}

export function signedLabel(member: RosterMember) {
  if (!member.waiver_signed_at) return '';
  const who = member.waiver_signer_role === 'self' ? 'the competitor (18+)' : 'parent or guardian';
  const how =
    member.waiver_method === 'email' ? `, by email — recorded by ${member.waiver_recorded_by ?? 'staff'}` : '';
  return `Signed by ${member.waiver_signed_name ?? '—'} (${who}${how}), ${new Date(member.waiver_signed_at).toLocaleString()}`;
}

/** Today in the browser's time zone, as the YYYY-MM-DD a date input uses. */
export const todayInput = () => new Date().toLocaleDateString('en-CA');

export const METHOD_LABEL: Record<DonationMethod, string> = {
  zelle: 'Zelle',
  online: 'Online',
  checkin: 'At check-in',
};

export function pledgeLabel(row: RosterRow) {
  if (!row.donation_pledge) return '—';
  return `$${row.donation_pledge}${row.donation_method ? ` · ${METHOD_LABEL[row.donation_method]}` : ''}`;
}

export function divisionLabel(division: Division | null) {
  return division ? DIVISIONS[division].label : '—';
}

export const STATUS_LABEL: Record<string, string> = {
  pending: 'Pending',
  confirmed: 'Confirmed',
  waitlist: 'Waitlist',
  cancelled: 'Cancelled',
};

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
export const isEmail = (value: string) => EMAIL.test(value.trim());

/** Trimmed text, or null for blank: what an optional column should store. */
export const blankToNull = (value: string | null | undefined) => {
  const trimmed = value?.trim() ?? '';
  return trimmed ? trimmed : null;
};

/** "2026-12-16: …", a line for a team's staff notes. */
export function noteLine(text: string) {
  return `${todayInput()}: ${text}`;
}

export function withNote(existing: string | null, line: string) {
  return [existing?.trim(), line].filter(Boolean).join('\n');
}

/** Registrants control names, so escape them before writing raw HTML. */
export function escapeHtml(text: unknown) {
  return String(text ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );
}

function csvCell(value: unknown): string {
  const text = value == null ? '' : String(value);
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** One row per competitor — the shape check-in sheets and mail merges want. */
export function toCsv(rows: RosterRow[]): string {
  const header = [
    'competitor_id',
    'team_code',
    'team_name',
    'slot',
    'full_name',
    'grade',
    'member_email',
    'guardian_name',
    'guardian_email',
    'division',
    'distance_attested',
    'school',
    'city',
    'state_region',
    'country',
    'status',
    'contact_name',
    'contact_email',
    'contact_phone',
    'coach_name',
    'coach_email',
    'notes',
    'staff_notes',
    'waiver_signed',
    'waiver_signed_by',
    'waiver_signer_role',
    'waiver_signed_at',
    'waiver_method',
    'waiver_recorded_by',
    'media_release_signed_by',
    'media_release_signed_at',
    'captain_waiver_ack_by',
    'captain_waiver_ack_at',
    'open_to_merge',
    'original_team_code',
    'merged_into',
    'donation_pledge',
    'donation_method',
    'donation_received',
    'confirmation_sent_at',
    'registered_at',
  ];

  const lines = rows.flatMap((row) =>
    (row.members.length ? row.members : [null]).map((member) =>
      [
        member?.competitor_id ?? '',
        row.team_code,
        row.team_name,
        member?.slot ?? '',
        member?.full_name ?? '',
        member?.grade ?? '',
        member?.email ?? '',
        member?.guardian_name ?? '',
        member?.guardian_email ?? '',
        divisionLabel(row.division),
        row.distance_attested ? 'yes' : '',
        row.school,
        row.city,
        row.state_region,
        row.country,
        row.status,
        row.contact_name,
        row.contact_email,
        row.contact_phone,
        row.coach_name,
        row.coach_email,
        row.notes,
        row.staff_notes,
        member ? (member.waiver_signed_at ? 'yes' : 'no') : '',
        member?.waiver_signed_name ?? '',
        member?.waiver_signer_role ?? '',
        member?.waiver_signed_at ?? '',
        member?.waiver_method ?? '',
        member?.waiver_recorded_by ?? '',
        row.media_release_signed_by,
        row.media_release_signed_at,
        row.liability_waiver ? row.liability_waiver_signed_by : '',
        row.liability_waiver_signed_at,
        row.open_to_merge ? 'yes' : '',
        member?.original_team_code ?? '',
        row.merged_into_code ?? '',
        row.donation_pledge,
        row.donation_method ? METHOD_LABEL[row.donation_method] : '',
        row.donation_received ? 'yes' : '',
        row.confirmation_sent_at,
        row.created_at,
      ]
        .map(csvCell)
        .join(','),
    ),
  );

  return [header.join(','), ...lines].join('\n');
}

/** Unique, order-preserving, blank-free. */
export function uniq(values: Array<string | null | undefined>): string[] {
  const seen = new Set<string>();
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed) seen.add(trimmed.toLowerCase());
  }
  return [...seen];
}

/** Text a search box matches a team against: names, IDs, emails, school. */
export function searchText(row: RosterRow) {
  return [
    row.team_code,
    row.team_name,
    row.school,
    row.contact_name,
    row.contact_email,
    row.coach_email,
    row.country,
    ...row.members.flatMap((member) => [
      member.competitor_id,
      member.full_name,
      member.email,
      member.guardian_name,
      member.guardian_email,
    ]),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}
