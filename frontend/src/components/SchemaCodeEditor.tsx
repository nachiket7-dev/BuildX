import CodeMirror from "@uiw/react-codemirror";
import { javascript } from "@codemirror/lang-javascript";
import { sql } from "@codemirror/lang-sql";
import { buildxEditorTheme, buildxExtensions } from "./theme/buildxTheme";

interface SchemaCodeEditorProps {
  value: string;
  mode: "sql" | "prisma" | "mongoose";
}

export default function SchemaCodeEditor({ value, mode }: SchemaCodeEditorProps) {
  return (
    <CodeMirror
      value={value}
      editable={false}
      readOnly
      maxHeight="520px"
      theme={buildxEditorTheme}
      extensions={[
        mode === "sql" ? sql() : javascript({ typescript: mode === "prisma" }),
        ...buildxExtensions,
      ]}
      className="text-xs font-mono"
    />
  );
}
