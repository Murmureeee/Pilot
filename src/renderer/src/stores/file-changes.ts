// @env browser
import { create, createStore } from "zustand";

import type { FileChangesStore } from "@renderer/lib/types";

import { fileChangeFolderPaths } from "../lib/file-changes";

function replyKey(sessionId: string, replyId: string): string {
  return JSON.stringify([sessionId, replyId]);
}

export const useFileChangesStore = create<FileChangesStore>((set) => ({
  review: null,
  savedReviews: new Map(),
  open: ({ sessionId, replyId, changeId, changePath, confirmUndo }) =>
    set(({ review, savedReviews }) => {
      const sameReply = review?.sessionId === sessionId && review.replyId === replyId;
      const previous = sameReply ? review : savedReviews.get(replyKey(sessionId, replyId));
      const expanded = previous?.expanded ?? [];
      const reveal = changePath ? fileChangeFolderPaths(changePath) : [];
      const collapsedFolders =
        previous?.collapsedFolders.filter((path) => !reveal.includes(path)) ?? [];
      return {
        savedReviews:
          !sameReply && review
            ? new Map(savedReviews).set(replyKey(review.sessionId, review.replyId), review)
            : savedReviews,
        review: {
          sessionId,
          replyId,
          expanded: changeId && !expanded.includes(changeId) ? [...expanded, changeId] : expanded,
          collapsedFolders,
          selectedId: changeId ?? previous?.selectedId,
          jump: { changeId },
          undoChangeId: confirmUndo && changeId ? changeId : null,
          viewer:
            previous?.viewer ??
            createStore(() => ({
              scrollTop: 0,
              treeScrollTop: 0,
              filter: "",
              wideTreeOpen: true,
              narrowTreeOpen: false,
            })),
        },
      };
    }),
  close: () =>
    set(({ review, savedReviews }) =>
      review
        ? {
            review: null,
            savedReviews: new Map(savedReviews).set(
              replyKey(review.sessionId, review.replyId),
              review,
            ),
          }
        : { review: null },
    ),
  setFolderOpen: (path, open) =>
    set((state) => {
      const { review } = state;
      if (!review || review.collapsedFolders.includes(path) === !open) return state;
      const collapsedFolders = open
        ? review.collapsedFolders.filter((folder) => folder !== path)
        : [...review.collapsedFolders, path];
      return { review: { ...review, collapsedFolders } };
    }),
  toggleFile: (id) =>
    set((state) => {
      const { review } = state;
      if (!review) return state;
      const expanded = review.expanded.includes(id)
        ? review.expanded.filter((item) => item !== id)
        : [...review.expanded, id];
      return {
        review: {
          ...review,
          expanded,
          selectedId: id,
          undoChangeId: review.undoChangeId === id ? null : review.undoChangeId,
        },
      };
    }),
  collapseFiles: () =>
    set((state) =>
      state.review ? { review: { ...state.review, expanded: [], undoChangeId: null } } : state,
    ),
  expandFiles: (ids) =>
    set((state) => (state.review ? { review: { ...state.review, expanded: ids } } : state)),
  confirmUndo: (id) =>
    set((state) => (state.review ? { review: { ...state.review, undoChangeId: id } } : state)),
  cancelUndo: (id) =>
    set((state) =>
      state.review?.undoChangeId === id
        ? { review: { ...state.review, undoChangeId: null } }
        : state,
    ),
}));
