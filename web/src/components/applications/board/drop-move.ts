/**
 * Which application a board drop moves, and to which stage.
 *
 * This was three lines inside `onDragEnd` in `ApplicationsBoard.tsx`, where no
 * test could run them (D20): the `find` could be turned to match every card
 * EXCEPT the dragged one and the whole gate stayed green — drag one application
 * to Interview and some other record's stage and stage dates are written.
 *
 * The dragged card is a draggable keyed by the application's id (`BoardCard`);
 * what it lands on is a column, a droppable keyed by its stage (`BoardColumn`).
 * Columns are the only droppables on the board, which is why the id it lands
 * on is read as the stage.
 */

import type { Application, Stage } from '@jojo/service/core/model'

/** dnd-kit's `UniqueIdentifier`, without importing the library for a type. */
type DragId = string | number

export type DropMove = { app: Application; stage: Stage }

/** A drag that means no move: both halves absent, so the board's guard reads it. */
export type NoDrop = { app?: undefined; stage?: undefined }

/**
 * The move a finished drag means, or an empty answer when it means none: let
 * go over nothing, or a card that is no longer in the pool the board was given.
 *
 * A drop on the card's own column is still a move here; `moveRowStage` is the
 * one place that decides a move to the same stage writes nothing.
 */
export function dropMove(
  apps: readonly Application[],
  activeId: DragId,
  overId: DragId | null | undefined,
): DropMove | NoDrop {
  const stage = overId as Stage | undefined
  const app = apps.find((a) => a.id === String(activeId))
  return stage && app ? { app, stage } : {}
}
