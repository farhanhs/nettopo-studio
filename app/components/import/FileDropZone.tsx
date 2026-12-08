"use client";

import { useState } from "react";

type FileDropZoneProps = {
  busy: boolean;
  onFiles: (files: FileList | File[]) => void;
};

export function FileDropZone({ busy, onFiles }: FileDropZoneProps) {
  const [dragging, setDragging] = useState(false);

  return (
    <label
      className={`transfer-drop file-drop-zone ${dragging ? "dragging" : ""}`}
      onDragEnter={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragOver={(event) => event.preventDefault()}
      onDragLeave={() => setDragging(false)}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        if (event.dataTransfer.files.length > 0) onFiles(event.dataTransfer.files);
      }}
    >
      <strong>拖放或選擇拓樸資料</strong>
      <p>JSON 備份、文字文件（.txt／.md）或 CSV 組合。CSV Bundle v2 必須正好五檔；不接受 ZIP 匯入。</p>
      <input
        type="file"
        accept=".txt,.md,.csv,.json,text/plain,text/markdown,text/csv,application/json"
        multiple
        disabled={busy}
        onChange={(event) => {
          if (event.target.files?.length) onFiles(event.target.files);
          event.currentTarget.value = "";
        }}
      />
    </label>
  );
}
