import { CornerName } from "../../components/CornerName";
import { Page } from "../../components/Page";
import { Eyebrow, PageHeading } from "../../components/PageHeading";
import { Pending } from "../../components/Pending";
import type { CornerSlug } from "../corners";
import { CornerNav } from "./CornerNav";

export function StoriesPage({ corner }: { corner: CornerSlug }) {
  return (
    <Page>
      <div className="flex flex-col gap-3">
        <Eyebrow>
          <CornerName corner={corner} cross="text-ink-dim" />
        </Eyebrow>
        <PageHeading>Stories</PageHeading>
      </div>
      <CornerNav corner={corner} current="stories" />
      <Pending label="Neighbours' stories" className="min-h-64" />
    </Page>
  );
}
