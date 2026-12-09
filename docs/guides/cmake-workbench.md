# Woody CMake workbench

Woody uses the installed Windows CMake/CTest and MinGW tools. It does not download
or bundle a compiler. Open a project conversation and select the build icon next
to the terminal icon in the conversation header.

## Panel layout

The header shows the project (or a selector when the workspace holds several),
Rescan, the Build / Debug / Settings views and the AI access switch. A dot on
Settings marks unsaved edits.

- **Build**: the toolbar holds the build options from the variants file, Build,
  Configure, CTest and Run, Cancel while a job runs, and the last job's status
  with a live timer. The sidebar shows the project paths (relative to the
  project where possible), the local tools with their check results, and the run
  settings. The console on the right has two tabs. Build output colors errors,
  warnings and command lines. Problems lists the errors and warnings read from
  gcc/clang, MSVC, the linker and CMake itself; a failed job opens on it.
  Selecting a problem with a file opens that file at the reported line in the
  preview beside the chat; Show in output jumps to the line in the log.
- **Debug**: see `gdb-workbench.md`.
- **Settings**: tool paths with their check results, build options (target,
  parallel jobs, timeout, 32-bit verification), the program to run, and how the
  variants file is read. Save stores them; Build and the other actions also save
  current edits first. Parallel jobs default to Auto, one job per CPU thread of
  the computer that builds, as VS Code's CMake Tools does; clear Auto to enter a
  number from 1 to 32. Settings saved by releases without Auto that still hold
  the old default of 2 are read as Auto once.

## Project setup

Woody first checks `CMakeLists.txt` in the current conversation's project directory.
If it is absent, Woody searches subdirectories and automatically opens the only
CMake source root found. It stops descending at each source root, so component
`CMakeLists.txt` files do not become separate candidates. Multiple independent
projects appear in the project selector. Choose one to load its variants and
saved build settings. Woody remembers that explicit choice for this workspace in
its user data, using a relative source path. No developer-machine or installation
path is used. A moved workspace is detected afresh; multiple projects may require
selection again at the new location.
Generated directories (`build`, `out`, `dist`, `CMakeFiles`, `cmake-build-*`),
dependency directories (`node_modules`), version-control directories and directory
links are skipped. Searches stop with an explicit error after 2,000 directories,
50,000 entries or 16 levels; use a narrower project directory in that case.

Once found, the source directory is used for settings, builds, AI access and GDB.
Subsequent operations stay bound to it, even if its CMake file is later removed.
Reopening the panel or selecting Rescan projects discovers the workspace again.
An empty workspace shows an empty state with rescan available. If a saved source
directory disappears, Woody selects the only remaining candidate or waits for a
new choice. Switching or rescanning with unsaved settings requires confirmation;
both controls are disabled during a build or debug operation. Detection never
launches CMake or GDB and does not grant AI access automatically. Woody reads
`cmake-variants.yaml` or `.yml` at the project root or in `.vscode` (one file only).
Supported choice fields are `short`, `long`, `buildType`, scalar `settings`, and
string `env`; dimensions have `default`, `choices`, and optional labels. Unknown
fields, unknown selections and conflicting settings produce explicit errors.
Without a variants file, Debug and Release are provided. CMake presets and VS Code
kits/settings are not imported.

If a branch switch removes saved variants, the panel shows a warning and the
current defaults for those selections. Review and save the choices before an AI
build; inspection itself never overwrites your saved settings.

A project's build type and product variant choices come from its YAML. Woody
does not invent macro names. Project macros, compiler flags and other
firmware-specific options remain the project's responsibility.

## Installed tools

Leave executable paths empty for PATH detection, or enter absolute paths to
`cmake.exe`, `ctest.exe`, `gcc.exe`, `g++.exe`, and `mingw32-make.exe`. CTest is
also searched beside CMake; G++ and make are searched beside GCC. Paths containing
spaces are supported. No shell command strings are used.

Check tools verifies CMake >= 3.5, tool availability, and a real C/C++ compilation
and link probe as appropriate for the project. With the default 32-bit option,
probes use `-m32` and their PE headers must be x86. The probe is never executed.
A 64-bit GCC installation may lack the required 32-bit runtime libraries.

Configure and the first Build of a configuration run the same version checks and
link probes, then record the result in `.woody/cmake/history.json` in the
workspace (that folder has its own `.gitignore`). A later Build with the same
configuration hash skips the checks, and skips configuring too when its build
directory still holds `CMakeCache.txt`; CMake reconfigures by itself when
`CMakeLists.txt` changes. A changed tool or variant changes the hash, so the checks
run again. Configure always checks again and refreshes the record.

Configure uses the `MinGW Makefiles` generator and sets
`CMAKE_EXPORT_COMPILE_COMMANDS=ON`. Outputs are isolated in
`build/woody/<configuration-hash>/`; selections, effective settings and toolchain
identity affect the hash. The exact directory is shown in the panel and AI tool
results. `compile_commands.json` remains there; point clangd at that directory.
Woody does not copy it over a project-owned file.

CTest runs in the selected configured directory. Build the UnitTest variant
first. Zero discovered tests is an error, and failed tests retain their output.
Builds use a single active-operation lock per project, shared by all panels and
AI calls. Cancel terminates the process tree; already generated files remain.
Logs are bounded and older output may be discarded.

Settings are saved per canonical project under the Woody user data directory
(`%APPDATA%/WoodyUi/cmake/projects`), outside the source tree. The panel saves
current edits before starting an action. Settings cannot be changed through MCP.

## AI access

Select `woody-cmake` for a new conversation and enable AI access for the project
in the build panel. Enabling the MCP in Settings alone does not attach it to an
existing conversation. All selected MCP sessions can access enabled projects;
the toggle is project-scoped, not an exclusive grant to the current chat.
Access resets when Woody exits. Disabling access blocks subsequent AI calls;
cancel a running job separately if it should stop.

The AI uses `cmake_projects`, `cmake_inspect`, `cmake_start`, `cmake_read`, and
`cmake_cancel`. Start returns a job ID promptly. Read reports running/succeeded/
failed/cancelled and incremental logs. After a timeout, inspect the latest job
before retrying a start. GUI and AI always see the same job.

## Running the virtual meter

Set the executable path relative to the displayed build directory, for example
`bin/meter.exe`. Supply one argument per line. Run captures stdout/stderr until
exit, cancellation or timeout. Only a Windows executable inside that configured
build directory can run. With 32-bit verification enabled, it must be x86.
This runner has no interactive stdin, window automation or register decoder.

CMake and CTest do not read meter business registers. The workbench's Debug tab
uses installed GDB to read values, status bits and configuration represented by
variables or memory in the virtual meter process; see `gdb-workbench.md`.
CLI or serial/TCP access is an alternative when the virtual meter exposes those
interfaces. A successful build or an exit code of zero does not establish meter
accuracy or register correctness.

## Validation boundary

Automated tests use temporary projects and controlled process fixtures, including
real process-tree cancellation. The actual offline firmware, its variants file,
32-bit MinGW runtime and business-register interface must be tested on the target
computer. No firmware-specific register address or protocol is assumed here.
