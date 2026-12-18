import {
  type CollisionDetection,
  DndContext,
  type DragEndEvent,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { splitFrontmatter } from "@t3tools/shared/studio/frontmatter";
import {
  type FolderNode,
  folderDestinations,
  folderName,
  folderParent,
  folderPath,
  folderTree,
  movedFolderPath,
  type PieceMeta,
  readPieceMeta,
} from "@t3tools/shared/studio/vault";
import { T, useGT, useMessages, Var } from "gt-react";
import {
  ChevronRightIcon,
  EllipsisIcon,
  FolderIcon,
  FolderInputIcon,
  FolderPlusIcon,
  PencilIcon,
  PlusIcon,
  Trash2Icon,
} from "lucide-react";
import { type ReactNode, useRef, useState } from "react";

import { cn } from "~/lib/utils";

import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../ui/alert-dialog";
import { Button } from "../ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuItemDetail,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../ui/menu";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { toastManager } from "../ui/toast";
import { studioShortcutLabel } from "./StudioDocument";
import { patchStudioFrontmatter, useStudioDocument } from "./studioDocumentSession";
import { usePieceStatusLabels } from "./StudioPieceChrome";
import { useStudioPreferencesStore } from "./studioPreferencesStore";
import { StudioRailHeading, StudioRailRow } from "./StudioSplit";
import {
  saveVaultFolders,
  type StudioVaultRef,
  vaultFailureMessage,
  type VaultPiece,
} from "./studioVault";
import { refreshStudioVaultIndex } from "./studioVaultIndex";

// useSensor keeps options by identity, so these stay outside the component.
const POINTER_OPTIONS = { activationConstraint: { distance: 6 } };
/** A section and four folders inside one another: a deeper one would not fit the list. */
const MAX_FOLDER_DEPTH = 5;
const INDENT_PX = 12;
const TOP = "";

// A folder is dragged and dropped on under one id; a draft is only ever dragged.
const FOLDER = "folder:";
const PIECE = "piece:";
const dropId = (path: string) => `${FOLDER}${path}`;
const placeLabel = (path: string) => path.replaceAll("/", " / ");

function MoveToLabel() {
  return <T context="heading above the folders a draft can be moved to">Move to</T>;
}

function TopOfListLabel() {
  return <T context="the top of the list of drafts, outside every folder">Drafts</T>;
}

/** Folders sit inside one another, so the smallest one under the pointer is the one meant. */
const innermostFolder: CollisionDetection = (args) => {
  const area = (id: string | number) => {
    const rect = args.droppableRects.get(id);
    return rect ? rect.width * rect.height : Number.POSITIVE_INFINITY;
  };
  return pointerWithin(args).toSorted((left, right) => area(left.id) - area(right.id));
};

const folderPaths = (node: FolderNode<VaultPiece>): ReadonlyArray<string> =>
  node.folders.flatMap((child) => [child.path, ...folderPaths(child)]);

type Naming =
  | { readonly kind: "new"; readonly parent: string | null }
  | { readonly kind: "rename"; readonly path: string };

interface Filed {
  readonly folder: string | null;
  /** Where the vault had the piece when it was moved; once it says something else, it wins. */
  readonly base: string | null;
}

function PieceRow(props: {
  readonly meta: PieceMeta;
  readonly current: boolean;
  readonly onClick: () => void;
}) {
  const labels = usePieceStatusLabels();
  return (
    <StudioRailRow
      current={props.current}
      title={props.meta.title}
      detail={labels[props.meta.status]}
      onClick={props.onClick}
    />
  );
}

/** The open piece's row follows its page, so a new title shows in the list as it is typed. */
function OpenPieceRow(props: {
  readonly vault: StudioVaultRef;
  readonly piece: VaultPiece;
  readonly onClick: () => void;
}) {
  const { state } = useStudioDocument(props.vault, props.piece.path);
  const meta =
    state.status === "ready" && state.exists
      ? readPieceMeta(splitFrontmatter(state.contents).data, props.piece.slug)
      : props.piece.meta;
  return <PieceRow current meta={meta} onClick={props.onClick} />;
}

// Mounted only while naming, so each name starts from what the folder is called now.
function FolderNameInput(props: {
  readonly initial: string;
  readonly label: string;
  readonly depth: number;
  readonly onCommit: (name: string) => void;
  readonly onCancel: () => void;
}) {
  // Enter and Escape blur the input as it unmounts; that blur must not commit again.
  const settled = useRef(false);
  return (
    <div className="py-0.5 pe-1" style={{ paddingInlineStart: 4 + props.depth * INDENT_PX }}>
      <input
        autoFocus
        dir="auto"
        defaultValue={props.initial}
        aria-label={props.label}
        placeholder={props.label}
        className="h-7 w-full rounded-md border border-input bg-transparent px-2 text-sm outline-none focus-visible:border-ring"
        onFocus={(event) => event.currentTarget.select()}
        onBlur={(event) => {
          if (!settled.current) props.onCommit(event.currentTarget.value);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Escape") {
            event.stopPropagation();
            settled.current = true;
            props.onCancel();
          } else if (event.key === "Enter") {
            settled.current = true;
            props.onCommit(event.currentTarget.value);
          }
        }}
      />
    </div>
  );
}

interface DraftListProps {
  readonly vault: StudioVaultRef;
  /** The open piece. */
  readonly slug: string | null;
  /** Every folder, outermost first, as the places a draft can be filed. */
  readonly places: ReadonlyArray<string>;
  /** While a folder is dragged, the places it can be dropped; null while a draft is. */
  readonly landing: ReadonlyArray<string | null> | null;
  readonly collapsed: ReadonlySet<string>;
  readonly naming: Naming | null;
  readonly creating: boolean;
  readonly onOpen: (slug: string) => void;
  readonly onFile: (slug: string, folder: string | null) => void;
  readonly onCollapse: (path: string, collapsed: boolean) => void;
  readonly onNewDraft: (folder: string) => void;
  readonly onNaming: (naming: Naming | null) => void;
  readonly onName: (naming: Naming, name: string) => void;
  readonly onMoveFolder: (path: string, parent: string | null) => void;
  readonly onDeleteFolder: (path: string) => void;
  readonly onDelete: (piece: VaultPiece) => void;
}

function DraftRow(props: DraftListProps & { readonly piece: VaultPiece; readonly depth: number }) {
  const gt = useGT();
  const { piece } = props;
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: `${PIECE}${piece.slug}` });
  const open = () => props.onOpen(piece.slug);
  return (
    <li
      ref={setNodeRef}
      className={cn("group/draft relative", isDragging && "opacity-40")}
      style={{ paddingInlineStart: props.depth * INDENT_PX }}
      {...listeners}
    >
      {piece.slug === props.slug ? (
        <OpenPieceRow vault={props.vault} piece={piece} onClick={open} />
      ) : (
        <PieceRow current={false} meta={piece.meta} onClick={open} />
      )}
      <span className="absolute end-1 top-1 flex rounded-md bg-accent opacity-0 transition-opacity group-focus-within/draft:opacity-100 group-hover/draft:opacity-100 has-data-popup-open:opacity-100 pointer-coarse:opacity-100">
        <Menu>
          <MenuTrigger
            render={<Button size="icon-xs" variant="ghost" />}
            aria-label={gt`Actions for ${{ draft: piece.meta.title }}`}
          >
            <EllipsisIcon />
          </MenuTrigger>
          <MenuPopup align="end">
            {props.places.length === 0 ? null : (
              <MenuGroup>
                <MenuGroupLabel>
                  <MoveToLabel />
                </MenuGroupLabel>
                <MenuRadioGroup
                  value={piece.meta.folder ?? TOP}
                  onValueChange={(value: string) =>
                    props.onFile(piece.slug, value === TOP ? null : value)
                  }
                >
                  <MenuRadioItem value={TOP} closeOnClick>
                    <TopOfListLabel />
                  </MenuRadioItem>
                  {props.places.map((place) => (
                    <MenuRadioItem key={place} value={place} closeOnClick>
                      {placeLabel(place)}
                    </MenuRadioItem>
                  ))}
                </MenuRadioGroup>
                <MenuSeparator />
              </MenuGroup>
            )}
            <MenuItem variant="destructive" onClick={() => props.onDelete(piece)}>
              <Trash2Icon />
              <T>Delete draft</T>
            </MenuItem>
          </MenuPopup>
        </Menu>
      </span>
    </li>
  );
}

function FolderBlock(
  props: DraftListProps & {
    readonly node: FolderNode<VaultPiece>;
    readonly depth: number;
  },
) {
  const gt = useGT();
  const { node, depth, ...shared } = props;
  const { naming } = props;
  const { setNodeRef, isOver } = useDroppable({ id: dropId(node.path) });
  const {
    setNodeRef: setDragRef,
    listeners: dragListeners,
    isDragging,
  } = useDraggable({ id: dropId(node.path) });
  const destinations = folderDestinations(props.places, node.path, MAX_FOLDER_DEPTH);
  const accepts = props.landing === null || props.landing.includes(node.path);
  const name = folderName(node.path);
  const section = depth === 0;
  const open = !props.collapsed.has(node.path);
  const adding = naming?.kind === "new" && naming.parent === node.path;
  const empty = node.pieces.length === 0 && node.folders.length === 0;

  return (
    <li
      ref={setNodeRef}
      data-over={isOver && accepts ? "" : undefined}
      className={cn(
        "rounded-md data-over:bg-accent/60",
        section && "mt-2",
        isDragging && "opacity-40",
      )}
    >
      {naming?.kind === "rename" && naming.path === node.path ? (
        <FolderNameInput
          initial={name}
          depth={depth}
          label={section ? gt`Section name` : gt`Folder name`}
          onCommit={(value) => props.onName(naming, value)}
          onCancel={() => props.onNaming(null)}
        />
      ) : (
        <div
          ref={setDragRef}
          className="group/folder flex h-8 items-center gap-0.5 pe-1"
          style={{ paddingInlineStart: 4 + depth * INDENT_PX }}
          {...dragListeners}
        >
          <button
            type="button"
            aria-expanded={open}
            onClick={() => props.onCollapse(node.path, open)}
            className={cn(
              "flex h-7 min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-left outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
              section ? "text-xs font-medium text-muted-foreground" : "text-sm",
            )}
          >
            <ChevronRightIcon
              className={cn(
                "size-3.5 shrink-0 text-muted-foreground transition-transform",
                open && "rotate-90",
              )}
            />
            {section ? null : <FolderIcon className="size-3.5 shrink-0 text-muted-foreground" />}
            <span className="truncate" dir="auto">
              {name}
            </span>
          </button>
          <span className="flex shrink-0 opacity-0 transition-opacity group-focus-within/folder:opacity-100 group-hover/folder:opacity-100 has-data-popup-open:opacity-100 pointer-coarse:opacity-100">
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt`New draft in ${{ folder: name }}`}
              disabled={props.creating}
              onClick={() => props.onNewDraft(node.path)}
            >
              <PlusIcon />
            </Button>
            <Menu>
              <MenuTrigger
                render={<Button size="icon-xs" variant="ghost" />}
                aria-label={gt`Actions for ${{ folder: name }}`}
              >
                <EllipsisIcon />
              </MenuTrigger>
              <MenuPopup align="end">
                {depth + 1 < MAX_FOLDER_DEPTH ? (
                  <MenuItem onClick={() => props.onNaming({ kind: "new", parent: node.path })}>
                    <FolderPlusIcon />
                    <T>New folder</T>
                  </MenuItem>
                ) : null}
                <MenuItem onClick={() => props.onNaming({ kind: "rename", path: node.path })}>
                  <PencilIcon />
                  <T>Rename</T>
                </MenuItem>
                {destinations.length === 0 ? null : (
                  <MenuSub>
                    <MenuSubTrigger>
                      <FolderInputIcon />
                      <MoveToLabel />
                    </MenuSubTrigger>
                    <MenuSubPopup>
                      {destinations.map((place) => (
                        <MenuItem
                          key={place ?? TOP}
                          onClick={() => props.onMoveFolder(node.path, place)}
                        >
                          {place === null ? <TopOfListLabel /> : placeLabel(place)}
                        </MenuItem>
                      ))}
                    </MenuSubPopup>
                  </MenuSub>
                )}
                <MenuItem onClick={() => props.onDeleteFolder(node.path)}>
                  <Trash2Icon />
                  {section ? <T>Delete section</T> : <T>Delete folder</T>}
                  <MenuItemDetail>
                    <T context="what happens to the drafts in a folder that is deleted">
                      Drafts are kept
                    </T>
                  </MenuItemDetail>
                </MenuItem>
              </MenuPopup>
            </Menu>
          </span>
        </div>
      )}
      {open ? (
        <ul className="flex flex-col gap-px">
          {adding ? (
            <li>
              <FolderNameInput
                initial=""
                depth={depth + 1}
                label={gt`Folder name`}
                onCommit={(value) => props.onName(naming, value)}
                onCancel={() => props.onNaming(null)}
              />
            </li>
          ) : null}
          {node.pieces.map((piece) => (
            <DraftRow key={piece.slug} {...shared} piece={piece} depth={depth + 1} />
          ))}
          {node.folders.map((child) => (
            <FolderBlock key={child.path} {...shared} node={child} depth={depth + 1} />
          ))}
          {empty && !adding ? (
            <li
              className="py-1 text-xs text-muted-foreground"
              style={{ paddingInlineStart: 14 + (depth + 1) * INDENT_PX }}
            >
              <T>No drafts here yet.</T>
            </li>
          ) : null}
        </ul>
      ) : null}
    </li>
  );
}

/** The whole list: a draft or a folder dropped outside every folder goes to the top. */
function TopOfList(props: { readonly accepts: boolean; readonly children: ReactNode }) {
  const { setNodeRef, isOver } = useDroppable({ id: dropId(TOP) });
  return (
    <div
      ref={setNodeRef}
      data-over={isOver && props.accepts ? "" : undefined}
      className="flex min-h-full flex-col data-over:bg-accent/30"
    >
      {props.children}
    </div>
  );
}

/** The vault's drafts as a list the writer arranges: sections, folders in them, and drafts. */
export function StudioDrafts(props: {
  readonly vault: StudioVaultRef;
  readonly pieces: ReadonlyArray<VaultPiece>;
  /** The folders `studio.json` lists. */
  readonly folders: ReadonlyArray<string>;
  readonly slug: string | null;
  readonly creating: boolean;
  readonly onOpen: (slug: string) => void;
  readonly onNewDraft: (folder: string | null) => void;
  readonly onDelete: (slug: string) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { vault } = props;
  const vaultKey = `${vault.environmentId}:${vault.cwd}:`;
  const collapsedKeys = useStudioPreferencesStore((store) => store.collapsedFolders);
  const setFolderCollapsed = useStudioPreferencesStore((store) => store.setFolderCollapsed);
  const [filed, setFiled] = useState<Readonly<Record<string, Filed>>>({});
  const [listed, setListed] = useState<{
    readonly folders: ReadonlyArray<string>;
    readonly base: string;
  } | null>(null);
  const [naming, setNaming] = useState<Naming | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<VaultPiece | null>(null);
  const sensors = useSensors(useSensor(PointerSensor, POINTER_OPTIONS));

  // A change shows at once; the vault's own list catches up when the files are saved.
  const listKey = props.folders.join("\n");
  const folders = listed !== null && listed.base === listKey ? listed.folders : props.folders;
  const pieces = props.pieces.map((piece) => {
    const move = filed[piece.slug];
    return move !== undefined && move.base === piece.meta.folder
      ? { ...piece, meta: { ...piece.meta, folder: move.folder } }
      : piece;
  });
  const tree = folderTree(folders, pieces, (piece) => piece.meta.folder);
  const places = folderPaths(tree);
  const collapsed = new Set(
    collapsedKeys.flatMap((key) => (key.startsWith(vaultKey) ? key.slice(vaultKey.length) : [])),
  );
  const moving = dragging?.startsWith(FOLDER) ? dragging.slice(FOLDER.length) : null;
  const landing = moving === null ? null : folderDestinations(places, moving, MAX_FOLDER_DEPTH);
  const draggedPiece = dragging?.startsWith(PIECE)
    ? pieces.find((piece) => piece.slug === dragging.slice(PIECE.length))
    : undefined;
  const draggedLabel = draggedPiece?.meta.title ?? (moving === null ? null : folderName(moving));

  const file = (
    moves: ReadonlyArray<{ readonly slug: string; readonly folder: string | null }>,
  ) => {
    const next: Record<string, Filed> = {};
    for (const move of moves) {
      const piece = props.pieces.find((candidate) => candidate.slug === move.slug);
      if (!piece) continue;
      next[piece.slug] = { folder: move.folder, base: piece.meta.folder };
      patchStudioFrontmatter(vault, piece.path, { folder: move.folder ?? undefined });
    }
    setFiled({ ...filed, ...next });
  };

  const list = async (next: ReadonlyArray<string>) => {
    setListed({ folders: next, base: listKey });
    const failure = await saveVaultFolders(vault, next);
    if (failure !== null) {
      setListed(null);
      toastManager.add({
        type: "error",
        title: gt`Could not save the folders`,
        description: vaultFailureMessage(failure, m) ?? undefined,
      });
    }
    await refreshStudioVaultIndex(vault);
  };

  /** Renames a folder, or with a null `to` takes it away and lifts what it held one level up. */
  const refile = (from: string, to: string | null, last = false) => {
    if (from === to) return;
    // A move lists every folder shown, so one that only a draft names keeps its place as well.
    const before = last ? places : folders;
    const next = before.flatMap((path) => movedFolderPath(path, from, to) ?? []);
    // A moved folder goes after the ones already there, so the folder it went into stays put.
    const settled = next.filter((path) => before.includes(path));
    void list(last ? [...settled, ...next.filter((path) => !before.includes(path))] : next);
    file(
      pieces.flatMap((piece) => {
        const folder = movedFolderPath(piece.meta.folder, from, to);
        return folder === piece.meta.folder ? [] : [{ slug: piece.slug, folder }];
      }),
    );
  };

  const name = (target: Naming, value: string) => {
    setNaming(null);
    const clean = folderPath(value.replaceAll("/", " "));
    if (clean === null) return;
    const parent = target.kind === "new" ? target.parent : folderParent(target.path);
    const path = parent === null ? clean : `${parent}/${clean}`;
    if (target.kind === "rename") refile(target.path, path);
    else if (!places.includes(path)) void list([...folders, path]);
  };

  const moveFolder = (path: string, parent: string | null) => {
    if (!folderDestinations(places, path, MAX_FOLDER_DEPTH).includes(parent)) return;
    // The menu also offers folders inside closed ones, so every folder above the place opens.
    (parent?.split("/") ?? []).forEach((_, index, names) =>
      setFolderCollapsed(`${vaultKey}${names.slice(0, index + 1).join("/")}`, false),
    );
    refile(path, parent === null ? folderName(path) : `${parent}/${folderName(path)}`, true);
  };

  const onDragEnd = (event: DragEndEvent) => {
    setDragging(null);
    if (event.over === null) return;
    const target = String(event.over.id).slice(FOLDER.length);
    const folder = target === TOP ? null : target;
    const active = String(event.active.id);
    if (active.startsWith(FOLDER)) {
      moveFolder(active.slice(FOLDER.length), folder);
      return;
    }
    const piece = pieces.find((candidate) => candidate.slug === active.slice(PIECE.length));
    if (piece && piece.meta.folder !== folder) file([{ slug: piece.slug, folder }]);
  };

  const listProps: DraftListProps = {
    vault,
    slug: props.slug,
    places,
    landing,
    collapsed,
    naming,
    creating: props.creating,
    onOpen: props.onOpen,
    onFile: (slug, folder) => file([{ slug, folder }]),
    onCollapse: (path, value) => setFolderCollapsed(`${vaultKey}${path}`, value),
    onNewDraft: (folder) => {
      setFolderCollapsed(`${vaultKey}${folder}`, false);
      props.onNewDraft(folder);
    },
    onNaming: (next) => {
      if (next?.kind === "new" && next.parent !== null) {
        setFolderCollapsed(`${vaultKey}${next.parent}`, false);
      }
      setNaming(next);
    },
    onName: name,
    onMoveFolder: moveFolder,
    onDeleteFolder: (path) => refile(path, folderParent(path)),
    onDelete: setDeleting,
  };
  const newDraftLabel = gt`New draft (${{ shortcut: studioShortcutLabel("N") }})`;

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={innermostFolder}
      onDragStart={(event) => setDragging(String(event.active.id))}
      onDragCancel={() => setDragging(null)}
      onDragEnd={onDragEnd}
    >
      <TopOfList accepts={landing === null || landing.includes(null)}>
        <StudioRailHeading
          action={
            <span className="flex">
              <SharedTooltipTrigger
                label={gt`New section`}
                side="bottom"
                render={
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={gt`New section`}
                    onClick={() => setNaming({ kind: "new", parent: null })}
                  />
                }
              >
                <FolderPlusIcon />
              </SharedTooltipTrigger>
              <SharedTooltipTrigger
                label={newDraftLabel}
                side="bottom"
                render={
                  <Button
                    size="icon-xs"
                    variant="ghost"
                    aria-label={gt`New draft`}
                    disabled={props.creating}
                    onClick={() => props.onNewDraft(null)}
                  />
                }
              >
                <PlusIcon />
              </SharedTooltipTrigger>
            </span>
          }
        >
          <T context="heading of the list of pieces of writing">Drafts</T>
        </StudioRailHeading>
        {props.pieces.length === 0 && tree.folders.length === 0 && naming === null ? (
          <p className="px-4 text-xs text-muted-foreground">
            <T>No drafts yet.</T>
          </p>
        ) : (
          <ul className="flex flex-col gap-px px-2 pb-4">
            {tree.pieces.map((piece) => (
              <DraftRow key={piece.slug} {...listProps} piece={piece} depth={0} />
            ))}
            {naming?.kind === "new" && naming.parent === null ? (
              <li className="mt-2">
                <FolderNameInput
                  initial=""
                  depth={0}
                  label={gt`Section name`}
                  onCommit={(value) => name(naming, value)}
                  onCancel={() => setNaming(null)}
                />
              </li>
            ) : null}
            {tree.folders.map((node) => (
              <FolderBlock key={node.path} {...listProps} node={node} depth={0} />
            ))}
          </ul>
        )}
      </TopOfList>
      <DragOverlay dropAnimation={null}>
        {draggedLabel === null ? null : (
          <div className="w-fit max-w-full cursor-grabbing truncate rounded-md border bg-popover px-2.5 py-1.5 text-sm font-medium text-popover-foreground shadow-lg">
            {draggedLabel}
          </div>
        )}
      </DragOverlay>
      <AlertDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open) setDeleting(null);
        }}
      >
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <T>
                Delete "<Var>{deleting?.meta.title}</Var>"?
              </T>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <T>
                The draft leaves Studio with its thread, script and assets. Its files are moved to
                the <code>content/.trash</code> folder of this project, where you can get them back.
              </T>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <Button
              variant="destructive"
              onClick={() => {
                if (deleting !== null) props.onDelete(deleting.slug);
                setDeleting(null);
              }}
            >
              <T>Delete draft</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </DndContext>
  );
}
