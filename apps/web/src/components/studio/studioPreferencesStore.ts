import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";

import { resolveStorage } from "~/lib/storage";

import { studioAmbience, type StudioAmbience } from "./studioAmbience";

interface StudioPreferencesState {
  /** Dims every paragraph but the one being written. */
  readonly focusMode: boolean;
  /** This session's soundscape. A browser needs a click to start sound, so it is not restored. */
  readonly ambience: StudioAmbience;
  /** The project Studio last wrote in, as `environmentId:projectId`. */
  readonly lastProjectKey: string | null;
  /** The folders of drafts that are closed, each as its vault and path. */
  readonly collapsedFolders: ReadonlyArray<string>;
  readonly setFolderCollapsed: (key: string, collapsed: boolean) => void;
  readonly setFocusMode: (focusMode: boolean) => void;
  readonly setAmbience: (ambience: StudioAmbience) => void;
  readonly setLastProjectKey: (lastProjectKey: string) => void;
}

export const useStudioPreferencesStore = create<StudioPreferencesState>()(
  persist(
    (set) => ({
      focusMode: false,
      ambience: "off",
      lastProjectKey: null,
      collapsedFolders: [],
      setFolderCollapsed: (key, collapsed) =>
        set((state) => ({
          collapsedFolders: collapsed
            ? [...state.collapsedFolders.filter((other) => other !== key), key]
            : state.collapsedFolders.filter((other) => other !== key),
        })),
      setFocusMode: (focusMode) => set({ focusMode }),
      setLastProjectKey: (lastProjectKey) => set({ lastProjectKey }),
      setAmbience: (ambience) => {
        studioAmbience.set(ambience);
        set({ ambience });
      },
    }),
    {
      name: "t3code:studio-preferences:v1",
      version: 1,
      storage: createJSONStorage(() =>
        resolveStorage(typeof window !== "undefined" ? window.localStorage : undefined),
      ),
      partialize: (state) => ({
        focusMode: state.focusMode,
        lastProjectKey: state.lastProjectKey,
        collapsedFolders: state.collapsedFolders,
      }),
    },
  ),
);
