import { useSyncExternalStore } from "react";
import { getCourseStableKeyParts } from "@/lib/ucas/schedule";
import type { CourseIdentity } from "@/lib/ucas/types";

const NOTE_CHANGE_EVENT = "ucas-course-note-change";
export const MAX_NOTE_LENGTH = 4000;

export function getCourseNoteStorageKey(account: string, course: CourseIdentity): string {
	const courseKey = getCourseStableKeyParts(course);
	return `ucas-course-note-v1:${JSON.stringify([account, ...courseKey])}`;
}

export function subscribeCourseNotes(notify: () => void) {
	window.addEventListener(NOTE_CHANGE_EVENT, notify);
	window.addEventListener("storage", notify);
	return () => {
		window.removeEventListener(NOTE_CHANGE_EVENT, notify);
		window.removeEventListener("storage", notify);
	};
}

export function readCourseNote(storageKey: string): string {
	if (!storageKey) return "";
	try {
		return window.localStorage.getItem(storageKey) ?? "";
	} catch {
		return "";
	}
}

export function writeCourseNote(storageKey: string, note: string): boolean {
	if (!storageKey) return false;
	try {
		const trimmed = note.trim();
		if (trimmed) {
			window.localStorage.setItem(storageKey, trimmed);
		} else {
			window.localStorage.removeItem(storageKey);
		}
		window.dispatchEvent(new Event(NOTE_CHANGE_EVENT));
		return true;
	} catch {
		return false;
	}
}

function emptyNote() {
	return "";
}

export function useCourseNote(account: string, course: CourseIdentity): string {
	const storageKey = account ? getCourseNoteStorageKey(account, course) : "";
	return useSyncExternalStore(subscribeCourseNotes, () => readCourseNote(storageKey), emptyNote);
}
