export { projectHash, WorkspaceError } from "./validation.ts";
export { openWorkspace } from "./workspace.ts";
export type {
  Capabilities, Session, Grant, Resource, Rights, Principal, WorkspaceCopy, Checkout,
  Draft, Save, Pending, Freeze, Target, Receipt, Version
} from "./contract.ts";
export type { Code, Removal } from "./validation.ts";
export type Workspace = Awaited<ReturnType<typeof import("./workspace.ts").openWorkspace>>;
