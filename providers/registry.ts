import { Info, Post, ProviderContext } from "./types";

export type ProviderCategory = "anime" | "film" | "tokusatsu" | "global" | "english" | "india" | "italy";

export interface ProviderEntry {
  display_name: string;
  value: string;
  version: string;
  icon?: string;
  type: ProviderCategory | string;
  priority?: number;
  source?: "public-api" | "custom" | "legacy";
  baseUrl?: string;
  disabled: boolean;
  supportsSearch?: boolean;
  supportsEpisodes?: boolean;
  supportsStream?: boolean;
  notes?: string;
}

export interface ProviderAdapter {
  getPosts: (args: {
    filter: string;
    page: number;
    providerValue: string;
    signal: AbortSignal;
    providerContext: ProviderContext;
  }) => Promise<Post[]>;
  getSearchPosts: (args: {
    searchQuery: string;
    page: number;
    providerValue: string;
    signal: AbortSignal;
    providerContext: ProviderContext;
  }) => Promise<Post[]>;
  getMeta: (args: {
    link: string;
    provider?: string;
    providerContext: ProviderContext;
  }) => Promise<Info>;
}

export interface FallbackResult<T> {
  provider: string;
  data: T;
  attempted: string[];
  errors: Record<string, string>;
}

/**
 * Dynamic provider registry allowing runtime add/enable/disable/re-prioritize
 * without rebuilding the application.
 */
export class HimeEveProviderRegistry {
  private entries: ProviderEntry[];
  private adapters = new Map<string, ProviderAdapter>();

  constructor(initialEntries: ProviderEntry[] = []) {
    this.entries = initialEntries.map((e) => ({ ...e }));
  }

  registerAdapter(value: string, adapter: ProviderAdapter): void {
    this.adapters.set(value, adapter);
  }

  upsertEntry(entry: ProviderEntry): void {
    const idx = this.entries.findIndex((e) => e.value === entry.value);
    if (idx >= 0) this.entries[idx] = { ...entry };
    else this.entries.push({ ...entry });
  }

  setEnabled(value: string, enabled: boolean): boolean {
    const entry = this.entries.find((e) => e.value === value);
    if (!entry) return false;
    entry.disabled = !enabled;
    return true;
  }

  setPriority(value: string, priority: number): boolean {
    const entry = this.entries.find((e) => e.value === value);
    if (!entry) return false;
    entry.priority = priority;
    return true;
  }

  getActiveByCategory(category: string): ProviderEntry[] {
    return this.entries
      .filter((e) => !e.disabled && e.type === category && this.adapters.has(e.value))
      .sort((a, b) => (a.priority ?? 50) - (b.priority ?? 50));
  }

  async fetchWithFallback<T>(
    category: string,
    fn: (adapter: ProviderAdapter, entry: ProviderEntry) => Promise<T>,
    isValid: (data: T) => boolean = (d) =>
      Array.isArray(d) ? d.length > 0 : d !== null && d !== undefined,
  ): Promise<FallbackResult<T>> {
    const candidates = this.getActiveByCategory(category);
    const attempted: string[] = [];
    const errors: Record<string, string> = {};

    for (const entry of candidates) {
      const adapter = this.adapters.get(entry.value)!;
      attempted.push(entry.value);
      try {
        const data = await fn(adapter, entry);
        if (isValid(data)) {
          return { provider: entry.value, data, attempted, errors };
        }
        errors[entry.value] = "Empty result returned";
      } catch (err) {
        errors[entry.value] = err instanceof Error ? err.message : String(err);
      }
    }

    throw new Error(
      `All providers failed for category "${category}". Attempted: ${attempted.join(", ")}. Errors: ${JSON.stringify(errors)}`,
    );
  }
}
