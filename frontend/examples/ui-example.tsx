import { Actions, Button, Feedback, Field, FormGrid, Panel } from "../app/_shared/ui/ui";

// Copy this scaffold into an appropriate client component and translate its labels.
export function Example({ onSave }: { onSave: () => void }) {
  return (
    <Panel aria-labelledby="example-title">
      <h2 id="example-title">Example</h2>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onSave();
        }}
      >
        <FormGrid>
          <Field htmlFor="example-name" label="Name">
            <input id="example-name" name="name" required />
          </Field>
        </FormGrid>
        <Feedback kind="status">Ready</Feedback>
        <Actions>
          <Button variant="primary" type="submit">
            Save
          </Button>
        </Actions>
      </form>
    </Panel>
  );
}
