import { Page } from "../../components/Page";
import { PageHeading } from "../../components/PageHeading";
import { Pending } from "../../components/Pending";

export function ProofPage() {
  return (
    <Page>
      <PageHeading>Proof</PageHeading>
      <Pending label="Sources and checks" className="min-h-64" />
    </Page>
  );
}
