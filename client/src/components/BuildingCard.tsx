import { roomKicker } from '@shared/buildings';
import type { BuildingSummary } from '@shared/types';
import { Link } from 'react-router-dom';

/** Building info shown in the map popup (or floating panel): number, name, who's here, Join button. */
export default function BuildingCard({ building }: { building: BuildingSummary }) {
  return (
    <div className="building-card">
      {roomKicker(building) && <p className="building-number">{roomKicker(building)}</p>}
      <h2>{building.name}</h2>
      <ul className="stats">
        <li>
          <strong>{building.onlineCount}</strong> in the chatroom now
        </li>
        <li>
          <strong>{building.onCampusNow}</strong> here right now (by schedule)
        </li>
      </ul>
      <p className="features">💬 Chat · ✏️ Whiteboards · 📈 Graphing calculator</p>
      <Link className="button primary" to={`/room/${building.id}`}>
        Join chatroom
      </Link>
    </div>
  );
}
