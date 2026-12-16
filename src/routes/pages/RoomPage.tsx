import { CornerName } from "../../components/CornerName";
import { Page } from "../../components/Page";
import { Eyebrow, PageHeading } from "../../components/PageHeading";
import { Pending } from "../../components/Pending";
import type { CornerSlug } from "../corners";

export function RoomPage({ corner, room }: { corner: CornerSlug; room: string }) {
  return (
    <Page className="min-h-full">
      <div className="flex flex-col gap-3">
        <Eyebrow>
          <CornerName corner={corner} cross="text-ink-dim" />
        </Eyebrow>
        <PageHeading>Room</PageHeading>
        <p className="flex flex-wrap items-baseline gap-x-3 font-display text-label text-ink-dim uppercase">
          Room code
          <code
            data-testid="room-code"
            className="font-mono text-sm tracking-normal break-all text-ink normal-case"
          >
            {room}
          </code>
        </p>
      </div>
      <Pending label="Second screen" className="min-h-80 flex-1" />
    </Page>
  );
}
