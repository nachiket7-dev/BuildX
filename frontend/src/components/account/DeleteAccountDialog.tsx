import { useState } from "react";
import { useAuth } from "../../hooks/useAuth";
import { useSubmit } from "../../hooks/useSubmit";
import { deleteAccount } from "../../lib/account";
import { forgetEverything } from "../../lib/session";
import { Button } from "../ui/Button";
import { FormError } from "../ui/FormError";
import { Input } from "../ui/Input";
import { Modal } from "../ui/Modal";
import { Proof, useProof } from "./Proof";

/** A new page, so that nothing of the account is left in this one. */
const leave = () => window.location.replace("/");

function DeleteAccountForm({ onClose, onDeleted }: { onClose: () => void; onDeleted: () => void }) {
  const { user } = useAuth();
  const { isBusy, error, setError, submit } = useSubmit();
  const proof = useProof("/account?open=delete");
  const [typed, setTyped] = useState("");
  return (
    <form
      className="account-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (proof.confirmed && typed.trim().toLowerCase() !== user?.email.toLowerCase()) {
          setError("This is not the email address of your account.");
          return;
        }
        void submit(async () => {
          await proof.with(deleteAccount);
          forgetEverything();
          onDeleted();
        });
      }}
    >
      <div className="account-form__text">
        <p>This deletes, at once and for good:</p>
        <ul>
          <li>your account, and every way to sign in to it</li>
          <li>all of your projects with their code, chats and earlier versions, also those in the gallery</li>
        </ul>
        <p>Repositories on GitHub stay yours. If you want to keep a project, download it first.</p>
      </div>
      <Proof proof={proof} disabled={isBusy} />
      {proof.confirmed && (
        <Input
          label="Type your email address to go on"
          helperText={user?.email}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          autoFocus
          required
          disabled={isBusy}
        />
      )}
      <FormError>{error}</FormError>
      <div className="account-form__actions">
        {proof.isPossible && <Button type="submit" variant="danger" loading={isBusy}>Delete my account</Button>}
        <Button variant="ghost" onClick={onClose} disabled={isBusy}>Keep my account</Button>
      </div>
    </form>
  );
}

export function DeleteAccountDialog({ isOpen, onClose }: { isOpen: boolean; onClose: () => void }) {
  const [isDeleted, setIsDeleted] = useState(false);
  if (isDeleted) {
    return (
      <Modal isOpen onClose={leave} title="Your account is deleted">
        <div className="account-form" role="status">
          <p>Your account and your projects are gone, and this browser has forgotten them too.</p>
          <div className="account-form__actions">
            <Button variant="primary" onClick={leave}>Go to the start page</Button>
          </div>
        </div>
      </Modal>
    );
  }
  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Delete your account?">
      <DeleteAccountForm onClose={onClose} onDeleted={() => setIsDeleted(true)} />
    </Modal>
  );
}
