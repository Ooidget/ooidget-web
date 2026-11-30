// Types for @ooidget/web/app, the application host (https://ooidget.org/spec/app-host). No operation throws: one that
// fails answers false (or null) and leaves the reason in the application's lastError.
import type { OoBundle } from "./element.js";

export type { OoBundle };

/** A root's state, or a patch of it. */
export type OoState = Record<string, unknown>;

export interface OoEnvironment {
  platform: string;
  desktop: string;
  windowFrame: "system" | "app";
  dark: boolean;
  hover?: boolean;
  reducedMotion?: boolean;
  [member: string]: unknown;
}

export interface OoPosition {
  path: string;
  layer: number;
  offset: number;
}

export interface OoSelection {
  anchor: OoPosition;
  focus: OoPosition;
  /** What a copy gives; ignored by select. */
  text?: string;
}

export interface OoModifiers {
  shift?: boolean;
  ctrl?: boolean;
  alt?: boolean;
  meta?: boolean;
}

export interface OoClipboard {
  read(): string | Promise<string>;
  /** false, or a rejection: the text was not taken. */
  write(text: string): unknown;
}

export interface OoApplicationOptions {
  /** A createCore() of this package's; else one is made. */
  core?: unknown;
  /** The interface's face: its bytes or its address. */
  uiFont?: ArrayBuffer | ArrayBufferView | string;
  /** Else the page's. */
  clipboard?: OoClipboard;
  /** Else the page's; null: no settings followed. */
  matchMedia?: ((query: string) => MediaQueryList) | null;
  /** What an image's name, or a face's, is resolved against when the bundle has no asset of that name; else the page's address. */
  assetBase?: string;
}

/** A file chosen or dropped: a page has no paths, so it is its name and its bytes. */
export interface OoFile {
  name: string;
  folder: false;
  /** null, the reason in lastError, when they cannot be read. */
  bytes(): Promise<Uint8Array | null>;
}

/** A file chosen to save to. */
export interface OoSaveFile extends OoFile {
  write(bytes: ArrayBuffer | ArrayBufferView): Promise<boolean>;
}

/** A folder chosen or dropped. */
export interface OoFolder {
  name: string;
  folder: true;
  /** The files in it, its folders' too, each named by its path within it ("a/b.txt"). */
  files(): Promise<OoFile[] | null>;
}

export interface OoFileFilter {
  label: string;
  /** File name extensions, with or without their dot. */
  extensions: string[];
}

export interface OoDialogOptions {
  /** One of the application's; a page's dialog is the page's all the same. */
  window?: AppWindow;
  /** Not shown: a page's dialog has no title of the application's. */
  title?: string;
  filters?: OoFileFilter[];
}

export interface OoSnapshotOptions {
  /** A bundle, or its JSON text. */
  bundle: OoBundle | string;
  root: string;
  state?: OoState | null;
  themes?: string[];
  width: number;
  height: number;
  /** 1 when not given. */
  scale?: number;
  /** Key names ("Tab", "Shift+Tab", "Ctrl+Home" ...) and steps, as the specification's snapshot has them. */
  steps?: (string | { click: [number, number] } | { move: [number, number] } | { menu: [number, number] } | { type: string } | { select: OoSelection | null })[];
}

export interface OoWindowOptions {
  width: number;
  height: number;
  /** A bundle, or its JSON text. */
  bundle: OoBundle | string;
  root: string;
}

export interface OoShownWindowOptions extends OoWindowOptions {
  /** The element of the page the window lives in. */
  element: HTMLElement;
  title?: string;
}

export interface Application {
  readonly lastError: string;
  open(options: OoShownWindowOptions): AppWindow | null;
  openHeadless(options: OoWindowOptions): AppWindow | null;
  /** The loop is the page's: returns at once. */
  run(): boolean;
  /** Closes the application's windows. */
  quit(): void;
  post(work: () => void): boolean;
  free(): void;
  after(milliseconds: number, work: () => void): number | null;
  every(milliseconds: number, work: () => void): number | null;
  cancel(timer: number): boolean;
  copyText(text: string): Promise<boolean>;
  readText(): Promise<string>;
  addFont(family: string, source: ArrayBuffer | ArrayBufferView | string): Promise<boolean>;
  textWidth(text: string, size: number, family?: string, weight?: number): number;
  /** The files chosen, [] when cancelled, null when the dialog cannot be shown. Ask from a person's input. */
  openFiles(options?: OoDialogOptions & { folders?: false; many?: boolean }): Promise<OoFile[] | null>;
  openFiles(options: OoDialogOptions & { folders: true; many?: boolean }): Promise<OoFolder[] | null>;
  /** [the file], [] when cancelled; without a save picker, a download, given at once. */
  saveFile(options: OoDialogOptions & { suggestedName: string }): Promise<OoSaveFile[] | null>;
  /** The code modules of a bundle (or its JSON text), in place of any added before. */
  addModules(bundle: OoBundle | string): boolean;
  /** The function's result; undefined when it cannot be done. The page waits for it. */
  call(module: string, fn: string, argument?: unknown): unknown;
  /** A PNG's bytes; null when it cannot be drawn (it needs a page). */
  snapshot(options: OoSnapshotOptions): Promise<Uint8Array | null>;
  environment(): OoEnvironment;
  overrideEnvironment(members: Partial<OoEnvironment>): boolean;
  onEnvironment(heard: (environment: OoEnvironment) => void): void;
}

export interface AppWindow {
  onCommand(heard: (method: string, params: unknown, from: string) => void): void;
  onChange(heard: (patch: OoState) => void): void;
  onResize(heard: (width: number, height: number) => void): void;
  onRoot(heard: (root: string) => void): void;
  onClose(heard: () => void): void;
  /** Files dragged from outside the page are over the window, or have left it. */
  onFileHover(heard: (over: boolean) => void): void;
  onFileDrop(heard: (files: (OoFile | OoFolder)[]) => void): void;

  readonly title: string;
  setTitle(title: string): boolean;
  size(): { width: number; height: number } | null;
  minimumSize(): [number, number] | null;
  /** The platform's resize, for a headless window; a shown window's element may also be sized by the page. */
  resize(width: number, height: number): boolean;
  draw(): boolean;
  close(): boolean;

  readonly root: string;
  setRoot(root: string, state?: OoState | null): boolean;
  setThemes(names: string[]): boolean;

  state(): OoState | null;
  setState(patch: OoState): boolean;
  call(method: string, args?: unknown): boolean;

  selection(): OoSelection | null;
  select(selection: OoSelection | null): boolean;
  copyText(text: string): Promise<boolean>;
  textWidth(text: string, size: number, family?: string, weight?: number): number;
  /** The height the browser's text takes wrapped at width; 0 when it fails: it needs a page. */
  paragraphHeight(text: string, size: number, width: number, family?: string): number;

  /** Input as the platform would give it: a headless window's only input. Points are in the area's units. */
  pointerMove(x: number, y: number, held?: OoModifiers): boolean;
  pointerDown(x: number, y: number, held?: OoModifiers & { button?: number }): boolean;
  pointerUp(x: number, y: number, held?: OoModifiers): boolean;
  pointerLeave(): boolean;
  contextMenu(x: number, y: number, held?: OoModifiers): boolean;
  wheel(x: number, y: number, notches: number, held?: OoModifiers): boolean;
  /** A KeyboardEvent.key name. */
  keyDown(key: string, held?: OoModifiers): boolean;
  keyUp(key: string, held?: OoModifiers): boolean;
  type(text: string): boolean;
  focusLost(): boolean;
  paste(): Promise<boolean>;

  readonly editing: boolean;
  cursor(): string;
  error(): string;
}

/** One a page, and one a core: null when the core has an application already. */
export declare function createApplication(options?: OoApplicationOptions): Promise<Application | null>;
