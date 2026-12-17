import type { ItemDTO } from "../../api/types";
import { useApp } from "../../app/context";
import { categoryEmoji } from "../../lib/categories";
import { daysLeftLabel, itemLine } from "../../lib/measure";
import { useItemOps } from "./useItemOps";

/** One item of Em casa: the row opens the item, the trailing button says one unit ran out (none without stock). */
export function ItemRow({ item, onOpen }: { item: ItemDTO; onOpen: () => void }) {
  const { canEdit } = useApp();
  const ops = useItemOps();
  const days = daysLeftLabel(item.forecast.daysLeft, item.unitsAtHome);
  return (
    <div className="pantry-row">
      <button type="button" className="row" onClick={onOpen}>
        <span className="emoji" aria-hidden="true">{categoryEmoji(item.category)}</span>
        <span className="pantry-text">
          <span className="desc">{item.name}</span>
          {days && <span className="meta">{days}</span>}
          <span className="meta">{itemLine(item)}</span>
          {item.forecast.disagree && <span className="meta">dieta e consumo discordam</span>}
        </span>
      </button>
      {canEdit && item.unitsAtHome > 0 && (
        <button type="button" className="chip finish-btn" aria-label={`${item.weighed ? "Acabou" : "Acabou um"}: ${item.name}`} onClick={() => void ops.finish(item)}>
          {item.weighed ? "Acabou" : "Acabou um"}
        </button>
      )}
    </div>
  );
}
