/**
 * Exercise worker recovery without storage or collector connections.
 * Provider failures must stay out of the log.
 */
import { it, vi, expect } from "vitest";
vi.mock("./db.mjs", () => ({}));
vi.mock("./runtime.mjs", () => ({}));
vi.mock("./monitor.mjs", () => ({}));
import { runCollectionCycle } from "./worker.mjs";

it("keeps the heartbeat and collects again after a redacted failure", async () => {
  const collect = vi.fn().mockRejectedValueOnce(Error("sensitive")).mockResolvedValue({failing:0, drift:1});
  const heartbeat = vi.fn();
  const log = vi.spyOn(console, "info").mockImplementation(() => {});
  try {
    await runCollectionCycle({}, {}, collect, heartbeat);
    await runCollectionCycle({}, {}, collect, heartbeat);
    expect(heartbeat).toHaveBeenCalledTimes(2);
    expect(log.mock.calls.map(([line]) => JSON.parse(line))).toMatchObject([
      {event:"failed", fields:{source:"collection"}}, {event:"collection", fields:{drift:1}},
    ]);
    expect(JSON.stringify(log.mock.calls)).not.toContain("sensitive");
  } finally { log.mockRestore(); }
});
