// From a key-spec chip on a part page to a table filter that finds similar
// parts (the chip's `like`, from keySpecs() in src/ui/spec-list.js).
// Uses the same filters as the table's Filter panel (src/table-filter.js),
// so the table opens with that filter set and shown in the panel. Returns
// null when the table has no filter for that spec (for example a column
// hidden because too few parts use it). No screen code: unit tested.

import { filtersFor } from './table-filter.js';
import { columnsFor } from './table-sort.js';

/** { [filter id]: value } for the table, or null. */
export function chipFilter(chip, category, parts) {
  const like = chip?.like;
  if (!like) return null;
  const filters = filtersFor(columnsFor(category, parts), parts);
  if (like.kind === 'range' || like.kind === 'number') {
    if (!filters.some((f) => f.id === like.id)) return null;
    // The panel's boxes hold text; numbers go in as their plain digits.
    const value = Object.fromEntries(Object.entries(like.value).map(([k, v]) => [k, String(v)]));
    return { [like.id]: value };
  }
  const choice = filters.find((f) => f.id === `choice:${like.key}`);
  if (choice) return { [choice.id]: [like.value] };
  const contains = filters.find((f) => f.id === `contains:${like.key}`);
  if (contains) return { [contains.id]: like.value };
  return null;
}
