import { CornerName } from "../../components/CornerName";
import { Page } from "../../components/Page";
import { Eyebrow, PageHeading } from "../../components/PageHeading";
import { Pending } from "../../components/Pending";
import { SeeTheYears } from "../../machine/SeeTheYears";
import { cornerRegion, type CornerSlug } from "../corners";
import { CornerNav } from "./CornerNav";

export function CornerPage({ corner }: { corner: CornerSlug }) {
  return (
    <Page className="min-h-full">
      <div className="flex flex-col gap-3">
        <Eyebrow>{cornerRegion(corner)}</Eyebrow>
        <PageHeading>
          <CornerName corner={corner} />
        </PageHeading>
      </div>
      <CornerNav corner={corner} current="corner" />
      <Pending label="Corner drawing" className="min-h-80 flex-1" />
      <SeeTheYears key={corner} corner={corner} />
    </Page>
  );
}
