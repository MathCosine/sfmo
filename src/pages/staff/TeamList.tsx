import { DIVISIONS, type Division } from '../../lib/config';
import {
  SLOT_CAP,
  STATUSES,
  STATUS_LABEL,
  hasRoom,
  isLive,
  waiverCounts,
  type NeedsFilter,
  type RosterRow,
} from './model';

export type DivisionCounts = Record<'all' | Division, { teams: number; competitors: number }>;

type Props = {
  rows: RosterRow[];
  counts: DivisionCounts;
  loading: boolean;
  selectedId: string | null;
  onSelect: (row: RosterRow) => void;
  query: string;
  onQuery: (value: string) => void;
  division: 'all' | Division;
  onDivision: (value: 'all' | Division) => void;
  status: string;
  onStatus: (value: string) => void;
  needs: NeedsFilter;
  onNeeds: (value: NeedsFilter) => void;
};

/** The left pane: find a team, then pick it to edit on the right. */
export function TeamList(props: Props) {
  const { rows, counts, loading, selectedId, onSelect } = props;
  const competitors = rows.reduce((sum, row) => sum + row.members.length, 0);

  return (
    <aside className="team-index" aria-label="Teams">
      <div className="team-index__filters">
        <div className="field">
          <label className="field__label" htmlFor="staff-search">
            Find a team or person
          </label>
          <input
            id="staff-search"
            className="input"
            type="search"
            placeholder="Name, ID, school or email"
            value={props.query}
            onChange={(event) => props.onQuery(event.target.value)}
          />
        </div>

        <div className="seg" role="group" aria-label="Division">
          {(['all', 'in_person', 'online'] as const).map((key) => (
            <button
              type="button"
              key={key}
              className={`seg__btn ${props.division === key ? 'seg__btn--on' : ''}`}
              aria-pressed={props.division === key}
              onClick={() => props.onDivision(key)}
            >
              {key === 'all' ? 'All' : DIVISIONS[key].label}
              <span className="seg__count">{counts[key].teams}</span>
            </button>
          ))}
        </div>

        <div className="team-index__selects">
          <label className="team-index__select">
            <span className="visually-hidden">Status</span>
            <select
              className="select select--inline"
              aria-label="Status"
              value={props.status}
              onChange={(event) => props.onStatus(event.target.value)}
            >
              <option value="all">Any status</option>
              {STATUSES.map((status) => (
                <option value={status} key={status}>
                  {STATUS_LABEL[status]}
                </option>
              ))}
            </select>
          </label>
          <label className="team-index__select">
            <span className="visually-hidden">Needs attention</span>
            <select
              className="select select--inline"
              aria-label="Needs attention"
              value={props.needs}
              onChange={(event) => props.onNeeds(event.target.value as NeedsFilter)}
            >
              <option value="all">Everything</option>
              <option value="waivers">Waivers to sign</option>
              <option value="merge">Open to combining</option>
            </select>
          </label>
        </div>
      </div>

      <p className="team-index__count mono" aria-live="polite">
        {loading
          ? 'Loading…'
          : `${rows.length} team${rows.length === 1 ? '' : 's'} · ${competitors} competitor${competitors === 1 ? '' : 's'}`}
      </p>

      {!loading && rows.length === 0 ? (
        <p className="team-index__empty">No teams match. New registrations appear here as they come in.</p>
      ) : (
        <ul className="team-index__list">
          {rows.map((row) => {
            const on = row.id === selectedId;
            const { signed, total } = waiverCounts(row);
            return (
              <li key={row.id}>
                <button
                  type="button"
                  className={`team-row ${on ? 'team-row--on' : ''} ${isLive(row) ? '' : 'team-row--cancelled'}`}
                  aria-current={on ? 'true' : undefined}
                  onClick={() => onSelect(row)}
                >
                  <span className="team-row__code pixel">{row.team_code}</span>
                  <span className="team-row__main">
                    <span className="team-row__name">{row.team_name}</span>
                    <span className="team-row__sub">
                      {row.members.length}/{SLOT_CAP} · {row.division ? DIVISIONS[row.division].label : 'No division'}
                      {row.school ? ` · ${row.school}` : ''}
                    </span>
                  </span>
                  <span className="team-row__flags">
                    {total > 0 && (
                      <span className={`pill ${signed === total ? 'pill--ok' : 'pill--todo'}`} title="Waivers signed">
                        {signed === total ? 'Waivers ✓' : `Waivers ${signed}/${total}`}
                      </span>
                    )}
                    {row.status !== 'pending' && (
                      <span className={`pill pill--${row.status}`}>{STATUS_LABEL[row.status] ?? row.status}</span>
                    )}
                    {isLive(row) && row.open_to_merge && hasRoom(row) && (
                      <span className="pill pill--merge">Open to combine</span>
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </aside>
  );
}
