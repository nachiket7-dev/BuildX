import { motion, useReducedMotion } from "framer-motion";
import { Link } from "react-router-dom";
import { rise } from "../lib/motion";
import { PageHead } from "./PageHead";

/** Says what the code does. Whoever changes what is stored or sent has to change this page, too. */
export function PrivacyPage() {
  const reducedMotion = useReducedMotion();
  return (
    <motion.main className="text-page" {...rise(reducedMotion)}>
      <PageHead title="Privacy" description="What BuildX keeps about you, who else gets to see it, and how to delete it." />
      <h1>Privacy</h1>
      <p>
        What BuildX keeps about you, who else gets to see it, and how to delete it.{" "}
        <time dateTime="2026-12-30">As of December 30, 2026.</time>
      </p>

      <h2>What BuildX keeps</h2>
      <ul>
        <li>
          <strong>Your account:</strong> your name, your email address, and a scrambled form of your password that nobody can
          turn back into it. If you connect GitHub, also the number of your GitHub account.
        </li>
        <li>
          <strong>Your projects:</strong> what you typed, the plans, the code, earlier versions, and the chats about them.
        </li>
        <li>
          <strong>Two counts:</strong> how often you used certain AI models in a day, and how often a project was opened by others.
        </li>
      </ul>

      <h2>Who sees your projects</h2>
      <p>
        A new project is private, so only you can open it. If you make it public, it is in the gallery: everyone can read its
        idea, its plan and its code, try the app, and make a copy. Your name and your email address are not shown there.
      </p>
      <p>A preview link is for whoever has it. It opens the app for one hour, and nothing else of the project.</p>

      <h2>AI services</h2>
      <p>
        To plan an app, write its code or answer you, BuildX sends what you typed, the plan, and the code that matters for it to
        an AI service. Mostly that is Google (Gemini), otherwise Groq, OpenRouter or Z.ai. Your name and your email address are
        not sent along.
      </p>
      <p>
        BuildX uses free plans of these services. On a free plan, a service may use what it gets to improve its products, and
        people who work there may read it. That is how{" "}
        <a className="text-link" href="https://ai.google.dev/gemini-api/terms" target="_blank" rel="noreferrer">
          Google handles it
        </a>
        , for example. So keep passwords, secrets and personal details out of your ideas and chats.
      </p>

      <h2>GitHub</h2>
      <p>
        If you sign in with GitHub, BuildX sees your public profile and your email addresses. It asks for access to your
        repositories only when you export a project. GitHub has a single permission for this, and it covers all of your
        repositories. BuildX uses it to create repositories for your projects, and to update those. You can take it back in{" "}
        <Link className="text-link" to="/account">your account</Link>.
      </p>

      <h2>Email</h2>
      <p>
        If you forget your password, or change it, you get an email about it. It is delivered by an email service, Brevo or
        Resend. BuildX sends no other emails.
      </p>

      <h2>Your browser, and other servers</h2>
      <p>
        BuildX sets no cookies, and there are no ads and no trackers. Your browser keeps your sign-in, your drafts and a few
        choices, such as the AI model.
      </p>
      <p>
        The website comes from Vercel, its server runs at Render, and its fonts come from Google. The preview of an app also
        loads parts from public servers, such as esm.sh. As on every website, these companies see the internet address (IP) of
        your device. BuildX itself uses it to limit requests and to count visits, and forgets it after two hours at the latest.
      </p>

      <h2>How to delete it</h2>
      <p>
        You can delete single projects in the list next to the studio, and everything at once in{" "}
        <Link className="text-link" to="/account">your account</Link>. It is gone right away. Repositories on GitHub stay
        yours, and what an AI service has received until then stays there as long as its terms say.
      </p>

      <h2>Who runs BuildX</h2>
      <p>
        The person behind BuildX is{" "}
        <a className="text-link" href="https://github.com/nachiket7-dev" target="_blank" rel="noreferrer">
          nachiket7-dev on GitHub
        </a>
        . If you have a question about your data,{" "}
        <a className="text-link" href="https://github.com/nachiket7-dev/BuildX/issues" target="_blank" rel="noreferrer">
          ask it in the project there
        </a>
        . Everyone can read it, so leave out personal details.
      </p>
    </motion.main>
  );
}
