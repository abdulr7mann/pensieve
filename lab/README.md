# PENSIEVE Lab — first engagement

This folder gets you from a fresh checkout to a full, closed,
evidence-backed pentest run in about five minutes.

## What it does

One command runs the whole PENSIEVE loop against a safe, public
lab target (OWASP Juice Shop):

    init → scope → recon → plan → test → validate → report
         → retest → close

Every step is enforced by pensieve-sdk. It refuses to move to the
next step until the previous step has real evidence or a human
approval. Nothing is skipped, nothing is guessed.

## The five-minute path

    cd <pensieve-repo>
    ./install.sh --hermes --profile pentest
    bash lab/run.sh

That is it. `lab/run.sh` starts the lab, runs the loop, writes the
report, checks the evidence chain, and tears the network down.

## What you will see

A real finding — an unauthenticated `/ftp/` directory listing that
exposes a password vault, app source code, and backup files —
carried from recon, through an independent replay, into an approved
`REPORT.md`, with a hash-chained evidence ledger that verifies clean.

## Files

    run.sh   the full loop, one command
    start.sh just start the lab target (juice-shop) and stop there

## Prereqs

    Docker and Node.js 20 or newer.
    The Juice Shop image is pulled automatically on first run.
    About 4 GB of RAM while the containment network is up.

## Safety

Juice Shop is a public, throwaway test app with no real data.
Nothing here touches a live system. The containment network has
no route out and the egress proxy only allows the lab target.
