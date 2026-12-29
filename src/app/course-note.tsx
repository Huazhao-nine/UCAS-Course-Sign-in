import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import {
	getCourseNoteStorageKey,
	MAX_NOTE_LENGTH,
	useCourseNote,
	writeCourseNote,
} from "@/lib/client/course-notes";

type CourseNoteProps = {
	account: string;
	courseId?: string;
	courseName: string;
	teacherName: string;
};

export function CourseNoteButton({ account, courseId, courseName, teacherName }: CourseNoteProps) {
	const storageKey = getCourseNoteStorageKey(account, { courseId, courseName, teacherName });
	const note = useCourseNote(account, { courseId, courseName, teacherName });
	const [editing, setEditing] = useState(false);
	const label = courseName || "未命名课程";

	return (
		<>
			<button
				type="button"
				className={note ? "course-note-button course-note-button--saved" : "course-note-button"}
				aria-label={`${label}：${note ? "查看或编辑备注" : "添加备注"}`}
				aria-haspopup="dialog"
				onClick={() => setEditing(true)}
			>
				{note ? "有备注" : "备注"}
			</button>
			{editing ? (
				<CourseNoteEditor
					key={storageKey}
					storageKey={storageKey}
					courseName={label}
					initialNote={note}
					onClose={() => setEditing(false)}
				/>
			) : null}
		</>
	);
}

function CourseNoteEditor({
	storageKey,
	courseName,
	initialNote,
	onClose,
}: {
	storageKey: string;
	courseName: string;
	initialNote: string;
	onClose: () => void;
}) {
	const dialog = useRef<HTMLDialogElement>(null);
	const editor = useRef<HTMLTextAreaElement>(null);
	const titleId = useId();
	const helpId = useId();
	const [draft, setDraft] = useState(initialNote);
	const [error, setError] = useState("");

	useEffect(() => {
		dialog.current?.showModal();
		editor.current?.focus();
	}, []);

	function save(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		if (!writeCourseNote(storageKey, draft)) {
			setError("浏览器暂时无法保存备注，已保留当前输入，请重试。");
			return;
		}
		dialog.current?.close();
	}

	return (
		<dialog ref={dialog} className="course-note-dialog" aria-labelledby={titleId} onClose={onClose}>
			<form onSubmit={save}>
				<h3 id={titleId}>{courseName} · 课程备注</h3>
				<textarea
					ref={editor}
					className="focus-ring input-surface"
					aria-label="课程备注"
					aria-describedby={helpId}
					placeholder="例如：12 月 18 日 14:00 考试，带学生证"
					rows={5}
					maxLength={MAX_NOTE_LENGTH}
					value={draft}
					onChange={(event) => setDraft(event.target.value)}
				/>
				<p id={helpId}>仅保存在当前浏览器。清空后保存可删除备注。</p>
				{error ? (
					<p className="course-note-dialog__error" role="alert">
						{error}
					</p>
				) : null}
				<div className="course-note-dialog__actions">
					<button
						type="button"
						className="action-btn action-btn--quiet min-h-10 rounded-lg px-4 text-sm"
						onClick={() => dialog.current?.close()}
					>
						取消
					</button>
					<button type="submit" className="action-btn action-btn--primary min-h-10 rounded-lg px-4 text-sm font-semibold">
						保存备注
					</button>
				</div>
			</form>
		</dialog>
	);
}
