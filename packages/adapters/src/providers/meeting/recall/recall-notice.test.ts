// Modified by Agental: new file in the Agental white-label of Rakazo (Apache-2.0, see NOTICE).
import { BRANDS } from "@rakazo/contracts/brand";
import { expect, it } from "vitest";
import { meetingRecordingNotice } from "./recall-meeting.js";

it("tells everyone in the meeting who records it, and on Humanic how to object", () => {
  expect(meetingRecordingNotice(BRANDS.agental)).toContain(BRANDS.agental.name);
  expect(meetingRecordingNotice(BRANDS.agental)).not.toContain("do not agree");
  expect(meetingRecordingNotice(BRANDS.humanic)).toContain("Humanic");
  expect(meetingRecordingNotice(BRANDS.humanic)).toContain("If you do not agree, say so now");
});
