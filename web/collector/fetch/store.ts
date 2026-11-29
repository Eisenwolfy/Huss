import { db } from "@/collector/context";

export type StoredPage = {
  status: string;
  fetchedVia: string;
  error: string;
  contentHash: string;
  fetchedAt: Date;
  changedAt: Date;
  picturesWaiting?: number | null;
  destinations?: string[];
  residents?: string[];
};

export type PageRow = {
  policyId: string;
  url: string;
  title: string;
  publisher: string;
  official: boolean;
  destinations: string[];
  residents?: string[];
  status: string;
  httpStatus: number | null;
  error: string;
  fetchedAt: Date;
  content?: { fetchedVia: string; text: string; contentHash: string; changedAt: Date; picturesWaiting?: number };
};

export type PageStore = {
  find(policyId: string, url: string): Promise<StoredPage | null>;
  save(row: PageRow): Promise<void>;
  note(policyId: string, url: string, note: { httpStatus: number | null; error: string }): Promise<void>;
  rescope(policyId: string, url: string, destinations: string[], residents?: string[]): Promise<void>;
};

export function databaseStore(): PageStore {
  return {
    find(policyId, url) {
      return db().sourcePage.findUnique({
        where: { policyId_url: { policyId, url } },
        select: {
          status: true,
          fetchedVia: true,
          error: true,
          contentHash: true,
          fetchedAt: true,
          changedAt: true,
          picturesWaiting: true,
          destinations: true,
          residents: true,
        },
      });
    },
    async save({ policyId, url, content, ...rest }) {
      await db().sourcePage.upsert({
        where: { policyId_url: { policyId, url } },
        create: { policyId, url, ...rest, ...content },
        update: { ...rest, ...content },
      });
    },
    async note(policyId, url, note) {
      await db().sourcePage.update({ where: { policyId_url: { policyId, url } }, data: note });
    },
    async rescope(policyId, url, destinations, residents) {
      await db().sourcePage.update({ where: { policyId_url: { policyId, url } }, data: { destinations, ...(residents ? { residents } : {}) } });
    },
  };
}
