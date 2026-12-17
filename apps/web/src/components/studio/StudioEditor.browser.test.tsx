import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { StudioEditor } from "./StudioEditor";

const TABLE = "| a | b |\n| - | - |\n| 1 | 2 |";

describe("StudioEditor", () => {
  it("writes what is typed back as Markdown and keeps Markdown it cannot edit", async () => {
    const onChange = vi.fn<(markdown: string) => void>();
    await using screen = await render(
      <StudioEditor
        markdown={`A **bold** start.\n\n${TABLE}\n\n- [ ] ship it\n`}
        revision={0}
        ownRevision={false}
        placeholder="Start writing"
        ariaLabel="Draft"
        focusMode={false}
        autoFocus
        onChange={onChange}
      />,
    );
    const editor = screen.getByRole("textbox", { name: "Draft" });
    await expect.element(editor).toHaveFocus();

    await userEvent.keyboard(" today");

    await vi.waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith(
        `A **bold** start.\n\n${TABLE}\n\n- [ ] ship it today\n`,
      ),
    );

    await userEvent.keyboard(
      "{Enter}{Enter}{Tab}one{Enter}{Tab}two{Enter}{Shift>}{Tab}{Tab}{/Shift}three",
    );

    await expect.element(editor).toHaveFocus();
    await vi.waitFor(() =>
      expect(onChange).toHaveBeenLastCalledWith(
        `A **bold** start.\n\n${TABLE}\n\n- [ ] ship it today\n\n- one\n  - two\n\nthree\n`,
      ),
    );
  });

  it("loads an outside edit and hands a highlighted passage to the agent", async () => {
    const onAgentAction = vi.fn();
    const editorWith = (markdown: string, revision: number) => (
      <StudioEditor
        markdown={markdown}
        revision={revision}
        ownRevision={false}
        placeholder="Start writing"
        ariaLabel="Draft"
        focusMode={false}
        onChange={() => {}}
        onAgentAction={onAgentAction}
      />
    );
    await using screen = await render(editorWith("Kept.\n\nFirst draft.\n", 0));
    await screen.rerender(editorWith("Kept.\n\nThe agent's *tighter* draft.\n", 1));
    const editor = screen.getByRole("textbox", { name: "Draft" });
    await expect.element(editor).toHaveTextContent("Kept.The agent's tighter draft.");
    const lit = [...screen.container.querySelectorAll(".studio-outside-edit")];
    expect(lit.map((block) => block.textContent)).toEqual(["The agent's tighter draft."]);

    await userEvent.click(editor);
    await userEvent.keyboard("{ControlOrMeta>}a{/ControlOrMeta}");
    await userEvent.click(page.getByRole("button", { name: "Tighten" }));

    expect(onAgentAction).toHaveBeenCalledWith("tighten", "Kept.\n\nThe agent's *tighter* draft.");
  });
});
