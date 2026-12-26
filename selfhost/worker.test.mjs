/**
 * Exercise worker recovery without storage or collector connections.
 * Provider failures must stay out of the log.
 */
import { it, vi, expect } from "vitest";
vi.mock("./db.mjs", () => ({}));
vi.mock("./runtime.mjs", () => ({}));
vi.mock("./monitor.mjs", () => ({}));
import { workerLoop } from "./worker.mjs";

it("keeps the heartbeat and collects again after a redacted failure", async () => {
  const collect = vi.fn().mockRejectedValueOnce(Error("sensitive")).mockResolvedValue({failing:0, drift:1});
  const heartbeat = vi.fn();
  const log = vi.spyOn(console, "info").mockImplementation(() => {});
  try {
    const stop = Error("end test after retry");
    const pause = vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(stop);
    await expect(workerLoop({}, {}, null, {collectNow:collect, heartbeat, pause})).rejects.toBe(stop);
    expect(pause.mock.calls).toEqual([[60000],[60000]]);
    expect(collect).toHaveBeenCalledTimes(2);
    expect(heartbeat).toHaveBeenCalledWith("/tmp/heartbeat", expect.stringMatching(/^\d+$/));
    expect(heartbeat.mock.invocationCallOrder[0]).toBeLessThan(pause.mock.invocationCallOrder[0]);
    expect(collect.mock.invocationCallOrder[1]).toBeGreaterThan(pause.mock.invocationCallOrder[0]);
    expect(heartbeat).toHaveBeenCalledTimes(2);
    expect(log.mock.calls.map(([line]) => JSON.parse(line))).toMatchObject([
      {event:"failed", fields:{source:"collection", error:"CollectionError"}}, {event:"collection", fields:{drift:1}},
    ]);
    expect(JSON.stringify(log.mock.calls)).not.toContain("sensitive");
  } finally { log.mockRestore(); }
});
