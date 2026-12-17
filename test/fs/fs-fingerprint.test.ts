import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { FileSystem, SymlinkFollowMode } from "../../src/fs";

// Lets a test change the order the filesystem enumerates directory entries.
jest.mock("fs", () => {
  const actual = jest.requireActual<typeof fs>("fs");
  return {
    __esModule: true,
    ...actual,
    readdirSync: jest.fn(actual.readdirSync),
  };
});

describe("fs fingerprint", () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  describe("files", () => {
    test("does not change with the file name", () => {
      // GIVEN
      const workdir = fs.mkdtempSync(path.join(os.tmpdir(), "hash-tests"));
      const content = "Hello, world!";
      const input1 = path.join(workdir, "input1.txt");
      const input2 = path.join(workdir, "input2.txt");
      const input3 = path.join(workdir, "input3.txt");
      fs.writeFileSync(input1, content);
      fs.writeFileSync(input2, content);
      fs.writeFileSync(input3, content + "."); // add one character, hash should be different

      // WHEN
      const hash1 = FileSystem.fingerprint(input1);
      const hash2 = FileSystem.fingerprint(input2);
      const hash3 = FileSystem.fingerprint(input3);

      // THEN
      expect(hash1).toEqual(hash2);
      expect(hash3).not.toEqual(hash1);
    });

    test("works on empty files", () => {
      // GIVEN
      const workdir = fs.mkdtempSync(path.join(os.tmpdir(), "hash-tests"));
      const input1 = path.join(workdir, "empty");
      const input2 = path.join(workdir, "empty");
      fs.writeFileSync(input1, "");
      fs.writeFileSync(input2, "");

      // WHEN
      const hash1 = FileSystem.fingerprint(input1);
      const hash2 = FileSystem.fingerprint(input2);

      // THEN
      expect(hash1).toEqual(hash2);
    });
  });

  describe("directories", () => {
    test("works on directories", () => {
      // GIVEN
      const srcdir = path.join(__dirname, "fixtures", "symlinks");
      const outdir = fs.mkdtempSync(path.join(os.tmpdir(), "copy-tests"));
      FileSystem.copyDirectory(srcdir, outdir);

      // WHEN
      const hashSrc = FileSystem.fingerprint(srcdir);
      const hashCopy = FileSystem.fingerprint(outdir);

      // THEN
      expect(hashSrc).toEqual(hashCopy);
    });

    test("ignores requested files", () => {
      // GIVEN
      const srcdir = path.join(__dirname, "fixtures", "symlinks");
      const outdir = fs.mkdtempSync(path.join(os.tmpdir(), "copy-tests"));
      FileSystem.copyDirectory(srcdir, outdir);

      // WHEN
      const hashSrc = FileSystem.fingerprint(srcdir, {
        exclude: ["*.ignoreme"],
      });

      fs.writeFileSync(path.join(outdir, `${hashSrc}.ignoreme`), "Ignore me!");
      const hashCopy = FileSystem.fingerprint(outdir, {
        exclude: ["*.ignoreme"],
      });

      // THEN
      expect(hashSrc).toEqual(hashCopy);
    });

    test("changes with file names", () => {
      // GIVEN
      const srcdir = path.join(__dirname, "fixtures", "symlinks");
      const cpydir = fs.mkdtempSync(
        path.join(os.tmpdir(), "fingerprint-tests"),
      );
      FileSystem.copyDirectory(srcdir, cpydir);

      // be careful not to break a symlink
      fs.renameSync(
        path.join(cpydir, "normal-dir", "file-in-subdir.txt"),
        path.join(cpydir, "move-me.txt"),
      );

      // WHEN
      const hashSrc = FileSystem.fingerprint(srcdir);
      const hashCopy = FileSystem.fingerprint(cpydir);

      // THEN
      expect(hashSrc).not.toEqual(hashCopy);
    });

    test("changes when a rename keeps the byte stream identical", () => {
      // GIVEN
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fingerprint-tests"));
      fs.writeFileSync(path.join(dir, "index.js"), "exports.handler = 1;");
      const before = FileSystem.fingerprint(dir);

      // WHEN
      fs.renameSync(path.join(dir, "index.js"), path.join(dir, "handler.js"));

      // THEN
      expect(FileSystem.fingerprint(dir)).not.toEqual(before);
    });

    test("changes when a file becomes executable", () => {
      // GIVEN
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fingerprint-tests"));
      fs.writeFileSync(path.join(dir, "run.sh"), "#!/bin/sh\n");
      fs.chmodSync(path.join(dir, "run.sh"), 0o644);

      // WHEN
      const before = FileSystem.fingerprint(dir);
      fs.chmodSync(path.join(dir, "run.sh"), 0o755);
      const after = FileSystem.fingerprint(dir);

      // THEN
      expect(after).not.toEqual(before);
    });

    test("does not depend on directory listing order", () => {
      // GIVEN
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fingerprint-tests"));
      for (const name of ["b.txt", "a.txt", "c"]) {
        fs.writeFileSync(path.join(dir, name), name);
      }
      const inOrder = FileSystem.fingerprint(dir);

      // WHEN the filesystem enumerates entries in another order
      const actual = jest.requireActual<typeof fs>("fs");
      jest
        .mocked(fs.readdirSync)
        .mockImplementation(((p: fs.PathLike) =>
          (
            actual.readdirSync(p) as string[]
          ).reverse()) as typeof fs.readdirSync);
      const reversed = FileSystem.fingerprint(dir);
      jest.mocked(fs.readdirSync).mockImplementation(actual.readdirSync);

      // THEN
      expect(reversed).toEqual(inOrder);
    });

    test("counts empty directories unless hashing as an archive", () => {
      // GIVEN
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fingerprint-tests"));
      fs.writeFileSync(path.join(dir, "file.txt"), "content");
      const before = FileSystem.fingerprint(dir);
      const beforeArchive = FileSystem.fingerprint(dir, { archive: true });

      // WHEN
      fs.mkdirSync(path.join(dir, "empty"));

      // THEN
      expect(FileSystem.fingerprint(dir)).not.toEqual(before);
      expect(FileSystem.fingerprint(dir, { archive: true })).toEqual(
        beforeArchive,
      );
    });
  });

  describe("symlinks", () => {
    test("changes with the contents of followed symlink referent", () => {
      // GIVEN
      const dir1 = fs.mkdtempSync(path.join(os.tmpdir(), "fingerprint-tests"));
      const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), "fingerprint-tests"));
      const target = path.join(dir1, "boom.txt");
      const content = "boom";
      fs.writeFileSync(target, content);
      fs.symlinkSync(target, path.join(dir2, "link-to-boom.txt"));

      // now dir2 contains a symlink to a file in dir1

      // WHEN
      const original = FileSystem.fingerprint(dir2);

      // now change the contents of the target
      fs.writeFileSync(target, "changing you!");
      const afterChange = FileSystem.fingerprint(dir2);

      // revert the content to original and expect hash to be reverted
      fs.writeFileSync(target, content);
      const afterRevert = FileSystem.fingerprint(dir2);

      // THEN
      expect(original).not.toEqual(afterChange);
      expect(afterRevert).toEqual(original);
    });

    test("does not change with the contents of un-followed symlink referent", () => {
      // GIVEN
      const dir1 = fs.mkdtempSync(path.join(os.tmpdir(), "fingerprint-tests"));
      const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), "fingerprint-tests"));
      const target = path.join(dir1, "boom.txt");
      fs.writeFileSync(target, "boom");
      fs.symlinkSync(target, path.join(dir2, "link-to-boom.txt"));

      // WHEN
      const original = FileSystem.fingerprint(dir2, {
        follow: SymlinkFollowMode.NEVER,
      });
      fs.writeFileSync(target, "changing you!");
      const afterChange = FileSystem.fingerprint(dir2, {
        follow: SymlinkFollowMode.NEVER,
      });

      // THEN
      expect(afterChange).toEqual(original);
    });

    test("hashes an in-root link by the file it resolves to, not its spelling", () => {
      // GIVEN two trees whose nested link reaches the same file differently
      const fingerprintWithLink = (linkText: string) => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fingerprint-tests"));
        fs.mkdirSync(path.join(dir, "sub"));
        fs.writeFileSync(path.join(dir, "target.txt"), "target");
        fs.symlinkSync(linkText, path.join(dir, "sub", "link.txt"));
        return FileSystem.fingerprint(dir);
      };

      // THEN
      expect(fingerprintWithLink("./../target.txt")).toEqual(
        fingerprintWithLink("../target.txt"),
      );
      expect(fingerprintWithLink("../sub/../target.txt")).toEqual(
        fingerprintWithLink("../target.txt"),
      );
    });

    // Only macOS lets a symlink's own mode vary (Linux always reports 0777).
    (process.platform === "darwin" ? test : test.skip)(
      "does not change with a kept symlink's own mode",
      () => {
        // GIVEN
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), "fingerprint-tests"));
        fs.writeFileSync(path.join(dir, "target.txt"), "target");
        fs.symlinkSync("target.txt", path.join(dir, "link.txt"));
        fs.lchmodSync(path.join(dir, "link.txt"), 0o755);
        const before = FileSystem.fingerprint(dir);

        // WHEN
        fs.lchmodSync(path.join(dir, "link.txt"), 0o777);

        // THEN
        expect(FileSystem.fingerprint(dir)).toEqual(before);
      },
    );

    test("changes when an un-followed symlink's target changes", () => {
      // GIVEN
      const dir1 = fs.mkdtempSync(path.join(os.tmpdir(), "fingerprint-tests"));
      const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), "fingerprint-tests"));
      const targetA = path.join(dir1, "a.txt");
      const targetB = path.join(dir1, "b.txt");
      fs.writeFileSync(targetA, "same");
      fs.writeFileSync(targetB, "same");
      const link = path.join(dir2, "link.txt");
      fs.symlinkSync(targetA, link);

      // WHEN
      const original = FileSystem.fingerprint(dir2, {
        follow: SymlinkFollowMode.NEVER,
      });
      fs.unlinkSync(link);
      fs.symlinkSync(targetB, link);
      const afterRelink = FileSystem.fingerprint(dir2, {
        follow: SymlinkFollowMode.NEVER,
      });

      // THEN
      expect(afterRelink).not.toEqual(original);
    });
  });
});
