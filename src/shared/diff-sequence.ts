// @env all
import { MAX_DIFF_COMPARISONS, MAX_DIFF_SEARCH_DISTANCE } from "./constants";
import type { FileDiffLine } from "./contract";

function previousDiagonal(
  frontier: Int32Array,
  offset: number,
  diagonal: number,
  distance: number,
): number {
  return diagonal === -distance ||
    (diagonal !== distance && frontier[offset + diagonal - 1] < frontier[offset + diagonal + 1])
    ? diagonal + 1
    : diagonal - 1;
}

function reconstruct(
  history: Int32Array[],
  offset: number,
  oldIndex: number,
  newIndex: number,
): FileDiffLine["kind"][] {
  const kinds: FileDiffLine["kind"][] = [];
  for (let distance = history.length - 1; distance >= 0; distance--) {
    const frontier = history[distance];
    const diagonal = previousDiagonal(frontier, offset, oldIndex - newIndex, distance);
    const previousOld = frontier[offset + diagonal];
    const previousNew = previousOld - diagonal;
    while (oldIndex > previousOld && newIndex > previousNew) {
      kinds.push("context");
      oldIndex--;
      newIndex--;
    }
    if (distance === 0) break;
    if (oldIndex === previousOld) {
      kinds.push("added");
      newIndex--;
    } else {
      kinds.push("removed");
      oldIndex--;
    }
  }
  return kinds.reverse();
}

export function diffSequence(
  before: string[],
  after: string[],
): FileDiffLine["kind"][] | undefined {
  const limit = Math.min(before.length + after.length, MAX_DIFF_SEARCH_DISTANCE);
  if (Math.abs(before.length - after.length) > limit) return undefined;
  const offset = limit + 1;
  const frontier = new Int32Array(2 * offset + 1).fill(-1);
  const history: Int32Array[] = [];
  frontier[offset + 1] = 0;
  let comparisons = 0;
  for (let distance = 0; distance <= limit; distance++) {
    history.push(frontier.slice());
    for (let diagonal = -distance; diagonal <= distance; diagonal += 2) {
      const previous = previousDiagonal(frontier, offset, diagonal, distance);
      let oldIndex = frontier[offset + previous] + Number(previous < diagonal);
      let newIndex = oldIndex - diagonal;
      while (
        oldIndex < before.length &&
        newIndex < after.length &&
        before[oldIndex] === after[newIndex]
      ) {
        if (++comparisons > MAX_DIFF_COMPARISONS) return undefined;
        oldIndex++;
        newIndex++;
      }
      frontier[offset + diagonal] = oldIndex;
      if (oldIndex >= before.length && newIndex >= after.length)
        return reconstruct(history, offset, oldIndex, newIndex);
    }
  }
  return undefined;
}
