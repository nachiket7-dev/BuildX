import { useState } from "react";
import { Eye, EyeOff } from "./icons";
import { Input, type InputProps } from "./Input";

/** A password field that shows what was typed on request. */
export function PasswordInput(props: Omit<InputProps, "type" | "endAdornment">) {
  const [isShown, setIsShown] = useState(false);
  return (
    <Input
      {...props}
      type={isShown ? "text" : "password"}
      required
      endAdornment={
        <button
          type="button"
          className="auth-pw-toggle"
          onClick={() => setIsShown((shown) => !shown)}
          aria-label={isShown ? "Hide password" : "Show password"}
          aria-pressed={isShown}
          disabled={props.disabled}
        >
          {isShown ? <EyeOff size={15} /> : <Eye size={15} />}
        </button>
      }
    />
  );
}
