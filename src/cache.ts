/** Small bounded LRU map: a long session keeps its recent charts without growing without bound. */
export class Lru<K, V> {
	readonly #max: number;
	readonly #map = new Map<K, V>();

	constructor(max: number) {
		this.#max = Math.max(1, max);
	}

	get(key: K): V | undefined {
		const value = this.#map.get(key);
		if (value === undefined) return undefined;
		// Re-insert so eviction drops the least recently read entry.
		this.#map.delete(key);
		this.#map.set(key, value);
		return value;
	}

	set(key: K, value: V): void {
		if (this.#map.has(key)) this.#map.delete(key);
		else if (this.#map.size >= this.#max) {
			const oldest = this.#map.keys().next();
			if (!oldest.done) this.#map.delete(oldest.value);
		}
		this.#map.set(key, value);
	}

	clear(): void {
		this.#map.clear();
	}
}
