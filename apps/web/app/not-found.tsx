import Link from "next/link";
export default function NotFound() { return <div className="page"><h1>This page does not exist</h1><p className="my-4">The link may be old or mistyped.</p><Link className="btn btn-main" href="/">Go to the start page</Link></div>; }
