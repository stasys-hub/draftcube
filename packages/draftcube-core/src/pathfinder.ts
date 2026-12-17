import type { Coords, Size } from './schema/diagram.js';

export interface FindPathOptions {
  gridSize: Size;
  from: Coords;
  to: Coords;
  blocked?: ReadonlySet<string>;
}

interface HeapNode {
  index: number;
  fScore: number;
}

const SQRT2 = Math.SQRT2;

const DIRECTIONS: ReadonlyArray<readonly [number, number, number]> = [
  [0, -1, 1],
  [1, 0, 1],
  [0, 1, 1],
  [-1, 0, 1],
  [-1, -1, SQRT2],
  [1, -1, SQRT2],
  [1, 1, SQRT2],
  [-1, 1, SQRT2]
];

class MinHeap {
  private readonly items: HeapNode[] = [];

  get size(): number {
    return this.items.length;
  }

  push(node: HeapNode): void {
    this.items.push(node);
    this.bubbleUp(this.items.length - 1);
  }

  pop(): HeapNode | undefined {
    const top = this.items[0];
    const last = this.items.pop();
    if (this.items.length > 0 && last) {
      this.items[0] = last;
      this.sinkDown(0);
    }
    return top;
  }

  private bubbleUp(index: number): void {
    let i = index;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      const parentNode = this.items[parent];
      const currentNode = this.items[i];
      if (!parentNode || !currentNode || parentNode.fScore <= currentNode.fScore) {
        break;
      }
      this.items[parent] = currentNode;
      this.items[i] = parentNode;
      i = parent;
    }
  }

  private sinkDown(index: number): void {
    let i = index;
    const len = this.items.length;
    while (true) {
      const left = (i << 1) + 1;
      const right = left + 1;
      let smallest = i;

      const smallestNode = this.items[smallest];
      const leftNode = this.items[left];
      if (left < len && leftNode && smallestNode && leftNode.fScore < smallestNode.fScore) {
        smallest = left;
      }

      const bestSoFar = this.items[smallest];
      const rightNode = this.items[right];
      if (right < len && rightNode && bestSoFar && rightNode.fScore < bestSoFar.fScore) {
        smallest = right;
      }

      if (smallest === i) {
        break;
      }

      const currentNode = this.items[i];
      const swapNode = this.items[smallest];
      if (!currentNode || !swapNode) {
        break;
      }
      this.items[smallest] = currentNode;
      this.items[i] = swapNode;
      i = smallest;
    }
  }
}

const isWithinBounds = (tile: Coords, gridSize: Size): boolean => {
  return (
    Number.isInteger(tile.x) &&
    Number.isInteger(tile.y) &&
    tile.x >= 0 &&
    tile.y >= 0 &&
    tile.x < gridSize.width &&
    tile.y < gridSize.height
  );
};

/** Formats a tile coordinate into a deterministic map/set key. */
export const tileKey = (tile: Coords): string => `${tile.x},${tile.y}`;

/**
 * Computes an 8-directional shortest tile path between two coordinates inside a grid
 * using A* search with a binary min-heap, Euclidean diagonal cost (`Math.SQRT2`),
 * cardinal cost (`1`), Manhattan heuristic, and optional blocked tile avoidance.
 *
 * @param options - Grid dimensions, endpoints, and optional set of blocked `tileKey` coordinates.
 * @returns Ordered tile coordinates from `from` to `to` (inclusive), or `[]` if unreachable or out of bounds.
 */
export const findPath = ({ gridSize, from, to, blocked }: FindPathOptions): Coords[] => {
  if (
    !Number.isInteger(gridSize.width) ||
    !Number.isInteger(gridSize.height) ||
    gridSize.width <= 0 ||
    gridSize.height <= 0 ||
    !isWithinBounds(from, gridSize) ||
    !isWithinBounds(to, gridSize)
  ) {
    return [];
  }

  if (blocked && (blocked.has(tileKey(from)) || blocked.has(tileKey(to)))) {
    return [];
  }

  if (from.x === to.x && from.y === to.y) {
    return [{ x: from.x, y: from.y }];
  }

  const { width, height } = gridSize;
  const totalCells = width * height;
  const startIdx = from.y * width + from.x;
  const goalIdx = to.y * width + to.x;

  const gScore = new Float64Array(totalCells).fill(Number.POSITIVE_INFINITY);
  const cameFrom = new Int32Array(totalCells).fill(-1);
  const closed = new Uint8Array(totalCells);
  const openHeap = new MinHeap();

  gScore[startIdx] = 0;
  openHeap.push({
    index: startIdx,
    fScore: Math.abs(to.x - from.x) + Math.abs(to.y - from.y)
  });

  while (openHeap.size > 0) {
    const current = openHeap.pop();
    if (!current) {
      break;
    }

    const currIdx = current.index;
    if (closed[currIdx] === 1) {
      continue;
    }

    if (currIdx === goalIdx) {
      const path: Coords[] = [];
      let trace = goalIdx;
      while (trace !== -1) {
        path.push({ x: trace % width, y: Math.floor(trace / width) });
        trace = cameFrom[trace] ?? -1;
      }
      path.reverse();
      return path;
    }

    closed[currIdx] = 1;
    const cx = currIdx % width;
    const cy = Math.floor(currIdx / width);
    const currG = gScore[currIdx] ?? Number.POSITIVE_INFINITY;

    for (const [dx, dy, stepCost] of DIRECTIONS) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (nx < 0 || nx >= width || ny < 0 || ny >= height) {
        continue;
      }

      const neighborIdx = ny * width + nx;
      if (closed[neighborIdx] === 1) {
        continue;
      }

      if (blocked) {
        if (blocked.has(`${nx},${ny}`)) {
          continue;
        }
        // Prevent squeezing diagonally through a solid diagonal wall of two adjacent obstacles.
        if (
          dx !== 0 &&
          dy !== 0 &&
          blocked.has(`${cx + dx},${cy}`) &&
          blocked.has(`${cx},${cy + dy}`)
        ) {
          continue;
        }
      }

      const tentativeG = currG + stepCost;
      const existingG = gScore[neighborIdx] ?? Number.POSITIVE_INFINITY;
      if (tentativeG < existingG) {
        cameFrom[neighborIdx] = currIdx;
        gScore[neighborIdx] = tentativeG;
        const h = Math.abs(to.x - nx) + Math.abs(to.y - ny);
        openHeap.push({ index: neighborIdx, fScore: tentativeG + h });
      }
    }
  }

  return [];
};
