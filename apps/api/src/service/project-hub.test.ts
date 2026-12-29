// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { boardComments, projectToolsToken, signHubBody } from "./project-hub.js";

describe("project hub signature", () => {
  it("signs the time and the exact body, in the header format the hub checks", () => {
    const body = JSON.stringify({ type: "ticket.updated", external_id: "task_1" });
    const header = signHubBody("hub-secret", body, 1_800_000_000);
    const mac = createHmac("sha256", "hub-secret").update(`1800000000.${body}`).digest("hex");
    expect(header).toBe(`t=1800000000,v1=${mac}`);
    expect(signHubBody("hub-secret", `${body} `, 1_800_000_000)).not.toBe(header);
  });

  it("makes the tools token the hub recomputes for the same project", () => {
    // The hub's own test holds this same pair, so neither side can change the format alone.
    expect(projectToolsToken("0123456789abcdef0123456789abcdef", "proj_1")).toBe(
      "proj_1.56db6cbe4caed01739a8d15992d3bb62a1a4290c63f11e1bd2b222d017bee215",
    );
  });
});

describe("comments of a board record", () => {
  const read = (comments: string) =>
    boardComments(
      { id: "ticket-1", comments, updatedAt: "2027-01-05T00:00:00.000Z" },
      new Set(["Operator"]),
    );

  it("splits the one text into its notes, each with who, when and whether a bot wrote it", () => {
    const notes = read(
      "[2027-01-02 03:04] Operator: First.\n\nStill the first.\n\n[2027-01-03 10:00] Ada: Second: yes",
    );
    expect(notes).toEqual([
      expect.objectContaining({
        author: "Operator",
        by_bot: true,
        body: "First.\n\nStill the first.",
        at: "2027-01-02T03:04:00.000Z",
      }),
      expect.objectContaining({ author: "Ada", by_bot: false, body: "Second: yes" }),
    ]);
    expect(new Set(notes.map((note) => note.id)).size).toBe(2);
  });

  it("keeps a note's id when another is added, and words in no known form", () => {
    const [first] = read("[2027-01-02 03:04] Ada: First.");
    expect(read("[2027-01-02 03:04] Ada: First.\n\n[2027-01-02 03:05] Ada: More.")[0]).toEqual(
      first,
    );
    expect(read("Looks good")).toEqual([
      expect.objectContaining({
        author: "",
        by_bot: false,
        body: "Looks good",
        at: "2027-01-05T00:00:00.000Z",
      }),
    ]);
    expect(read("")).toEqual([]);
  });
});
