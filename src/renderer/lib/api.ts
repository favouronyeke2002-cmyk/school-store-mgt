import { supabase } from "./supabase";

// ─── SCHOOL SETTINGS ──────────────────────────────────────────────────────────
const LS_TERM = "pos_current_term";
const LS_CLASSES = "pos_class_list";
const LS_STREAMS = "pos_department_streams";
const LS_STREAM_REQUIRED_CLASSES = "pos_stream_required_classes";
const LS_CLASS_CATEGORY = "pos_class_category_map";
const LS_BUNDLE_CATEGORY_CACHE = "pos_bundle_category_cache";
const DEFAULT_CLASS_LIST =
  '["JSS1A","JSS1B","JSS2A","JSS2B","JSS3A","JSS3B","SS1A","SS1B","SS2A","SS2B","SS3A","SS3B"]';
const DEFAULT_STREAMS = ["Science", "Arts", "Commercial"];
const DEFAULT_STREAM_REQUIRED_CLASSES = ["SS1", "SS2", "SS3"];

export function seniorClassKey(
  className: string | null | undefined,
): string | null {
  const normalized = String(className || "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
  const match = normalized.match(/^SS([123])(?:[A-Z])?$/);
  return match ? `SS${match[1]}` : null;
}

function parseSettingArray(value: unknown, fallback: string[]): string[] {
  if (Array.isArray(value))
    return value.filter((item): item is string => typeof item === "string");
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed))
        return parsed.filter(
          (item): item is string => typeof item === "string",
        );
    } catch {
      return fallback;
    }
  }
  return fallback;
}

// Normalize legacy short-form term names to canonical long-form
function normalizeTerm(term: string | null | undefined): string {
  if (!term) return "First Term";
  const t = term.trim().toLowerCase();
  if (t === "1st term" || t === "1st term" || t === "term 1" || t === "term1")
    return "First Term";
  if (t === "2nd term" || t === "term 2" || t === "term2") return "Second Term";
  if (t === "3rd term" || t === "term 3" || t === "term3") return "Third Term";
  return term; // already canonical (e.g. "First Term")
}

export const settingsAPI = {
  async get() {
    const { data, error } = await supabase
      .from("school_settings")
      .select("*")
      .eq("id", 1)
      .maybeSingle();
    if (error) throw error;
    const result: any = data ? { ...data } : {};
    // Merge localStorage fallbacks for columns that may not exist in schema yet
    const rawTerm = result.current_term || localStorage.getItem(LS_TERM);
    result.current_term = normalizeTerm(rawTerm);
    localStorage.setItem(LS_TERM, result.current_term); // overwrite any stale short-form value
    if (!result.class_list)
      result.class_list =
        localStorage.getItem(LS_CLASSES) || DEFAULT_CLASS_LIST;
    result.streams = parseSettingArray(
      result.streams || localStorage.getItem(LS_STREAMS),
      DEFAULT_STREAMS,
    );
    result.stream_required_classes = parseSettingArray(
      result.stream_required_classes ||
        localStorage.getItem(LS_STREAM_REQUIRED_CLASSES),
      DEFAULT_STREAM_REQUIRED_CLASSES,
    );
    return result;
  },

  // ── Class Category Map helpers ────────────────────────────────────────────
  getClassCategoryMap(): Record<string, string> {
    try {
      const raw = localStorage.getItem(LS_CLASS_CATEGORY);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  },

  async saveClassCategoryMap(map: Record<string, string>): Promise<void> {
    const json = JSON.stringify(map);
    localStorage.setItem(LS_CLASS_CATEGORY, json);
    // Best-effort save to DB (column may not exist yet)
    const { error } = await supabase
      .from("school_settings")
      .upsert({ id: 1, class_category_map: json });
    if (error)
      console.warn(
        "class_category_map column not yet in schema — stored locally only",
      );
  },

  async save(updates: {
    school_name?: string;
    tagline?: string;
    phone_number?: string;
    logo_url?: string | null;
    academic_session?: string;
    address?: string;
    min_partial_payment_floor?: number;
    min_acceptance_partial_floor?: number;
    current_term?: string;
    class_list?: string;
    streams?: string[];
    stream_required_classes?: string[];
  }) {
    const {
      current_term,
      class_list,
      streams,
      stream_required_classes,
      ...baseUpdates
    } = updates;
    // Save base fields (always exist in schema)
    const { error } = await supabase
      .from("school_settings")
      .upsert({ id: 1, ...baseUpdates, updated_at: new Date().toISOString() });
    if (error) throw error;
    // Save new fields — fallback to localStorage if schema column missing
    if (current_term !== undefined) {
      localStorage.setItem(LS_TERM, current_term);
      const { error: e } = await supabase
        .from("school_settings")
        .upsert({ id: 1, current_term });
      if (e)
        console.warn("current_term column not yet in schema — stored locally");
    }
    if (class_list !== undefined) {
      localStorage.setItem(LS_CLASSES, class_list);
      const { error: e } = await supabase
        .from("school_settings")
        .upsert({ id: 1, class_list });
      if (e)
        console.warn("class_list column not yet in schema — stored locally");
    }
    if (streams !== undefined) {
      localStorage.setItem(LS_STREAMS, JSON.stringify(streams));
      const { error: e } = await supabase
        .from("school_settings")
        .upsert({ id: 1, streams });
      if (e) console.warn("streams column not yet in schema — stored locally");
    }
    if (stream_required_classes !== undefined) {
      localStorage.setItem(
        LS_STREAM_REQUIRED_CLASSES,
        JSON.stringify(stream_required_classes),
      );
      const { error: e } = await supabase
        .from("school_settings")
        .upsert({ id: 1, stream_required_classes });
      if (e)
        console.warn(
          "stream_required_classes column not yet in schema — stored locally",
        );
    }
    return { success: true };
  },
};

// ─── AUTH ─────────────────────────────────────────────────────────────────────
export const authAPI = {
  async loginPin(pin: string) {
    const { data, error } = await supabase
      .from("pos_users")
      .select("id, username, role")
      .eq("pin", pin)
      .eq("is_active", true)
      .maybeSingle();
    if (error) return { success: false, error: error.message };
    if (!data) return { success: false, error: "Invalid PIN" };
    if (data.role === "admin")
      return { success: false, error: "Admin must login with password" };
    return { success: true, user: data };
  },
  async loginPassword(password: string) {
    const { data, error } = await supabase
      .from("pos_users")
      .select("id, username, role")
      .eq("password", password)
      .eq("is_active", true)
      .maybeSingle();
    if (error) return { success: false, error: error.message };
    if (!data) return { success: false, error: "Invalid password" };
    return { success: true, user: data };
  },
};

// ─── SHIFTS ───────────────────────────────────────────────────────────────────
export const shiftAPI = {
  async getActive() {
    const { data, error } = await supabase
      .from("shifts")
      .select("*, pos_users(username)")
      .eq("status", "open")
      .order("opened_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    if (!data) return null;
    return { ...data, username: (data.pos_users as any)?.username };
  },
  async open(userId: number, openingCash: number) {
    const { data: existing } = await supabase
      .from("shifts")
      .select("id")
      .eq("status", "open")
      .maybeSingle();
    if (existing) throw new Error("A shift is already open. Close it first.");
    const { data, error } = await supabase
      .from("shifts")
      .insert({ user_id: userId, opening_cash: openingCash, status: "open" })
      .select()
      .single();
    if (error) throw error;
    return { success: true, shiftId: data.id };
  },
  async close(shiftId: number, closingCash: number) {
    const { data: shift } = await supabase
      .from("shifts")
      .select("*")
      .eq("id", shiftId)
      .single();
    if (!shift) throw new Error("Shift not found");
    const { data: cashSales } = await supabase
      .from("transactions")
      .select("amount_paid")
      .eq("shift_id", shiftId)
      .eq("payment_mode", "Cash")
      .neq("status", "VOIDED");
    const totalCashSales = (cashSales || []).reduce(
      (s: number, t: any) => s + Number(t.amount_paid),
      0,
    );
    const expectedCash = Number(shift.opening_cash) + totalCashSales;
    const difference = closingCash - expectedCash;
    const { error } = await supabase
      .from("shifts")
      .update({
        closing_cash: closingCash,
        expected_closing_cash: expectedCash,
        cash_difference: difference,
        closed_at: new Date().toISOString(),
        status: "closed",
      })
      .eq("id", shiftId);
    if (error) throw error;
    return { success: true, expectedCash, difference };
  },
  async getHistory() {
    const { data, error } = await supabase
      .from("shifts")
      .select("*, pos_users(username)")
      .order("opened_at", { ascending: false })
      .limit(50);
    if (error) throw error;
    return (data || []).map((s: any) => ({
      ...s,
      username: s.pos_users?.username,
    }));
  },
  async getExpectedCash(shiftId: number): Promise<number> {
    const { data: shift } = await supabase
      .from("shifts")
      .select("opening_cash")
      .eq("id", shiftId)
      .single();
    const { data: cashTxns } = await supabase
      .from("transactions")
      .select("amount_paid")
      .eq("shift_id", shiftId)
      .eq("payment_mode", "Cash")
      .neq("status", "VOIDED");
    const totalCashSales = (cashTxns || []).reduce(
      (s: number, t: any) => s + Number(t.amount_paid),
      0,
    );
    // Subtract cash expenses from the drawer
    const { data: cashExpenses } = await supabase
      .from("expenses")
      .select("amount")
      .eq("shift_id", shiftId)
      .eq("payment_mode", "Cash Drawer");
    const totalCashExpenses = (cashExpenses || []).reduce(
      (s: number, e: any) => s + Number(e.amount),
      0,
    );
    return (
      Number(shift?.opening_cash || 0) + totalCashSales - totalCashExpenses
    );
  },
};

// ─── STUDENTS ─────────────────────────────────────────────────────────────────
export const customerAPI = {
  async searchPOSProfiles(data: {
    search: string;
    studentClass?: string;
    departmentStream?: string;
    limit?: number;
    onError?: (error: unknown) => void;
  }) {
    try {
      const search = data.search.trim().replace(/\s+/g, " ");
      if (search.length < 3) return [];
      const limit = data.limit || 10;
      const tokens = search.toLowerCase().split(/\s+/).filter(Boolean);
      const escapeIlike = (value: string) => value.replace(/[\\%_]/g, "\\$&");

      const searchTable = async (table: "students" | "applicants") => {
        const classColumn =
          table === "students" ? "student_class" : "proposed_class";
        const columns =
          table === "students"
            ? (["name", "first_name", "last_name", "student_id"] as const)
            : ([
                "first_name",
                "last_name",
                "phone",
                "parent_name",
                "parent_phone",
              ] as const);
        const buildQuery = () => {
          let query = supabase.from(table).select("*");
          if (data.studentClass)
            query = query.eq(classColumn, data.studentClass);
          if (table === "applicants") query = query.neq("status", "enrolled");
          for (const token of tokens) {
            query = query.or(
              columns
                .map((column) => `${column}.ilike.%${escapeIlike(token)}%`)
                .join(","),
            );
          }
          return query;
        };
        const { data: records, error } = await buildQuery().limit(limit);
        if (error) throw error;
        const seen = new Set<string>();
        return (records || []).filter((record: any) => {
          const id = String(record.student_id || record.id);
          if (seen.has(id)) return false;
          seen.add(id);
          const searchableText = columns
            .map((column) => String(record[column] || "").toLowerCase())
            .join(" ");
          return (
            tokens.every((token) => searchableText.includes(token)) &&
            (!data.departmentStream ||
              !record.department_stream ||
              record.department_stream === data.departmentStream)
          );
        });
      };

      const [students, applicants] = await Promise.all([
        searchTable("students"),
        searchTable("applicants"),
      ]);
      const studentResults = students.map((record: any) => ({
        ...record,
        name:
          record.name ||
          `${record.first_name || ""} ${record.last_name || ""}`.trim(),
        _isApplicant: false,
      }));
      const applicantResults = applicants.map((record: any) => ({
        student_id: `__applicant__${record.id}`,
        name:
          record.full_name ||
          `${record.first_name || ""} ${record.last_name || ""}`.trim(),
        student_class: record.proposed_class || "Pending",
        current_fees_owed: 0,
        _isApplicant: true,
        _applicant: {
          ...record,
          full_name:
            record.full_name ||
            `${record.first_name || ""} ${record.last_name || ""}`.trim(),
        },
      }));
      return [...studentResults, ...applicantResults]
        .sort((a, b) => {
          const aName = String(a.name || "").toLowerCase();
          const bName = String(b.name || "").toLowerCase();
          const normalized = search.toLowerCase();
          return (
            Number(bName.startsWith(normalized)) -
            Number(aName.startsWith(normalized))
          );
        })
        .slice(0, limit * 2);
    } catch (error) {
      console.warn("POS customer search unavailable:", error);
      data.onError?.(error);
      return [];
    }
  },
  async findClassDuplicateProfiles(data: {
    firstName: string;
    lastName: string;
    studentClass: string;
  }) {
    try {
      const studentClass = data.studentClass.trim();
      const nameParts = `${data.firstName} ${data.lastName}`
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map((part) => part.toLowerCase())
        .filter((part, index, parts) => parts.indexOf(part) === index);
      if (nameParts.length === 0 || !studentClass) return [];
      const escapeIlike = (value: string) => value.replace(/[\\%_]/g, "\\$&");
      const findInTable = async (table: "students" | "applicants") => {
        const classColumn =
          table === "students" ? "student_class" : "proposed_class";
        const candidates: any[] = [];
        for (const namePart of nameParts) {
          for (const column of ["first_name", "last_name"] as const) {
            const { data: records, error } = await supabase
              .from(table)
              .select("*")
              .eq(classColumn, studentClass)
              .ilike(column, `%${escapeIlike(namePart)}%`)
              .limit(1000);
            if (error) throw error;
            candidates.push(...(records || []));
          }
        }

        const seen = new Set<string>();
        return candidates.filter((record) => {
          const id = String(record.student_id || record.id);
          if (seen.has(id)) return false;
          seen.add(id);
          const first = String(record.first_name || "").toLowerCase();
          const last = String(record.last_name || "").toLowerCase();
          return nameParts.every((part) => {
            return first.includes(part) || last.includes(part);
          });
        });
      };
      const [students, applicants] = await Promise.all([
        findInTable("students"),
        findInTable("applicants"),
      ]);
      return [
        ...students.map((record: any) => ({
          kind: "student" as const,
          record,
        })),
        ...applicants.map((record: any) => ({
          kind: "applicant" as const,
          record,
        })),
      ].sort((a, b) => {
        const expected = [...nameParts].sort().join(" ");
        const name = (record: any) =>
          [record.first_name || "", record.last_name || ""]
            .join(" ")
            .toLowerCase()
            .split(/\s+/)
            .filter(Boolean)
            .sort()
            .join(" ");
        return (
          Number(name(b.record) === expected) -
          Number(name(a.record) === expected)
        );
      });
    } catch (error) {
      console.warn("Class duplicate check unavailable:", error);
      throw error;
    }
  },
  async findSimilarProfiles(data: {
    firstName: string;
    lastName: string;
    studentClass?: string;
    partial?: boolean;
  }) {
    try {
      const firstName = data.firstName.trim();
      const lastName = data.lastName.trim();
      const studentClass = data.studentClass?.trim() || "";
      const partial = data.partial === true;
      const nameParts = `${firstName} ${lastName}`
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .map((part) => part.toLowerCase())
        .filter((part, index, parts) => parts.indexOf(part) === index);
      if (nameParts.length === 0 || !studentClass) return [];
      const escapeIlike = (value: string) => value.replace(/[\\%_]/g, "\\$&");

      const findInTable = async (table: "students" | "applicants") => {
        const classColumn =
          table === "students" ? "student_class" : "proposed_class";
        const matches: any[] = [];
        for (const namePart of nameParts) {
          for (const column of ["first_name", "last_name"] as const) {
            const { data: records, error } = await supabase
              .from(table)
              .select("*")
              .eq(classColumn, studentClass)
              .ilike(
                column,
                partial ? `%${escapeIlike(namePart)}%` : escapeIlike(namePart),
              )
              .limit(20);
            if (error) throw error;
            matches.push(...(records || []));
          }
        }

        const seen = new Set<string>();
        return matches.filter((record) => {
          const id = String(record.student_id || record.id);
          if (seen.has(id)) return false;
          seen.add(id);
          const first = String(record.first_name || "").toLowerCase();
          const last = String(record.last_name || "").toLowerCase();
          return nameParts.every((part) => {
            return partial
              ? first.includes(part) || last.includes(part)
              : first === part || last === part;
          });
        });
      };

      const [students, applicants] = await Promise.all([
        findInTable("students"),
        findInTable("applicants"),
      ]);
      return [
        ...students.map((record) => ({ kind: "student" as const, record })),
        ...applicants.map((record) => ({ kind: "applicant" as const, record })),
      ].sort((a, b) => {
        const fullName = (record: any) =>
          `${record.first_name || ""} ${record.last_name || ""}`
            .trim()
            .toLowerCase();
        const expected = nameParts.join(" ").toLowerCase();
        const swapped = [...nameParts].reverse().join(" ").toLowerCase();
        const aName = fullName(a.record);
        const bName = fullName(b.record);
        const aExact = aName === expected || aName === swapped ? 1 : 0;
        const bExact = bName === expected || bName === swapped ? 1 : 0;
        return bExact - aExact;
      });
    } catch (error) {
      console.warn("Similar profile search unavailable:", error);
      return [];
    }
  },
};

export const studentAPI = {
  async getAll(filters?: {
    search?: string;
    class?: string;
    departmentStream?: string;
    studentStatus?: string;
    feeHead?: "tuition" | "hostel" | "registration";
    page?: number;
    pageSize?: number;
    hasBalance?: boolean;
  }) {
    const pageSize = filters?.pageSize || 15;
    const page = filters?.page || 1;
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;
    let feeHeadStudentIds: string[] | null = null;
    if (filters?.feeHead) {
      const matchesFeeHead = (name: string, category?: string | null) => {
        const normalized = name.toLowerCase();
        if (filters.feeHead === "tuition")
          return (
            normalized.includes("tuition") || normalized.includes("school fee")
          );
        if (filters.feeHead === "hostel")
          return (
            normalized.includes("hostel") || normalized.includes("boarding")
          );
        return (
          category === "registration" ||
          normalized.includes("registration") ||
          normalized.includes("admission") ||
          normalized.includes("acceptance") ||
          normalized.includes("levy")
        );
      };
      const queryFilter =
        filters.feeHead === "tuition"
          ? "fee_type_name.ilike.%tuition%,fee_type_name.ilike.%school fee%"
          : filters.feeHead === "hostel"
            ? "fee_type_name.ilike.%hostel%,fee_type_name.ilike.%boarding%"
            : "fee_type_name.ilike.%registration%,fee_type_name.ilike.%admission%,fee_type_name.ilike.%acceptance%,fee_type_name.ilike.%levy%";
      const studentIds = new Set<string>();

      for (let offset = 0; ; offset += 1000) {
        const { data: fees, error: feesError } = await supabase
          .from("student_fees")
          .select(
            "student_id, amount_due, amount_paid, fee_types(name, fee_category)",
          )
          .range(offset, offset + 999);
        if (feesError) throw feesError;
        for (const fee of fees || []) {
          const feeType = fee.fee_types as any;
          if (
            Math.max(
              0,
              Number(fee.amount_due || 0) - Number(fee.amount_paid || 0),
            ) > 0 &&
            matchesFeeHead(feeType?.name || "", feeType?.fee_category)
          )
            studentIds.add(fee.student_id);
        }
        if (!fees || fees.length < 1000) break;
      }

      const ledgerBalances = new Map<string, Map<string, number>>();
      for (let offset = 0; ; offset += 1000) {
        const { data: entries, error: entriesError } = await supabase
          .from("ledger_entries")
          .select("student_id, entry_type, fee_type_name, amount")
          .or(queryFilter)
          .range(offset, offset + 999);
        if (entriesError) throw entriesError;
        for (const entry of entries || []) {
          const studentBalances =
            ledgerBalances.get(entry.student_id) || new Map<string, number>();
          const feeKey = String(entry.fee_type_name || "").toLowerCase();
          studentBalances.set(
            feeKey,
            (studentBalances.get(feeKey) || 0) +
              (entry.entry_type === "debit" ? 1 : -1) *
                Number(entry.amount || 0),
          );
          ledgerBalances.set(entry.student_id, studentBalances);
        }
        if (!entries || entries.length < 1000) break;
      }
      for (const [studentId, balances] of ledgerBalances) {
        if (Array.from(balances.values()).some((balance) => balance > 0))
          studentIds.add(studentId);
      }
      feeHeadStudentIds = Array.from(studentIds);
      if (feeHeadStudentIds.length === 0)
        return { students: [], total: 0, page, pageSize };
    }

    const buildQuery = (withStatus: boolean, withStream = true) => {
      let q = supabase
        .from("students")
        .select("*", { count: "exact" })
        .order("name")
        .range(from, to);
      const searchTokens =
        filters?.search?.trim().split(/\s+/).filter(Boolean) || [];
      for (const token of searchTokens) {
        const escaped = token.replace(/[\\%_]/g, "\\$&");
        q = q.or(`name.ilike.%${escaped}%,student_id.ilike.%${escaped}%`);
      }
      if (filters?.class && filters.class !== "all")
        q = q.eq("student_class", filters.class);
      if (withStream && filters?.departmentStream)
        q = q.eq("department_stream", filters.departmentStream);
      if (
        withStatus &&
        filters?.studentStatus &&
        filters.studentStatus !== "all"
      )
        q = q.eq("student_status", filters.studentStatus);
      if (filters?.hasBalance) q = q.gt("current_fees_owed", 0);
      if (feeHeadStudentIds) q = q.in("student_id", feeHeadStudentIds);
      return q;
    };

    let { data, error, count } = await buildQuery(true);
    if (error && (error.message || "").includes("department_stream")) {
      ({ data, error, count } = await buildQuery(true, false));
    }
    if (error && (error.message || "").includes("student_status")) {
      ({ data, error, count } = await buildQuery(false));
    }
    if (error) throw error;

    // Enrich each student row with a live balance computed from student_fees
    // so the Fees Owed column never relies on the potentially-stale stored column.
    const studentList = data || [];
    if (studentList.length > 0) {
      const ids = studentList.map((s: any) => s.student_id);
      const { data: feeRows, error: feeRowsError } = await supabase
        .from("student_fees")
        .select("student_id, amount_due, amount_paid, discount_amount")
        .in("student_id", ids);
      if (feeRowsError) throw feeRowsError;
      const { data: openingBalances, error: openingBalanceError } =
        await supabase
          .from("ledger_entries")
          .select("student_id, fee_type_name, amount")
          .in("student_id", ids)
          .eq("entry_type", "debit");
      if (openingBalanceError) throw openingBalanceError;
      const balanceMap = new Map<string, number>();
      const discountMap = new Map<string, number>();
      for (const sf of feeRows || []) {
        const bal = Math.max(0, Number(sf.amount_due) - Number(sf.amount_paid));
        balanceMap.set(
          sf.student_id,
          (balanceMap.get(sf.student_id) || 0) + bal,
        );
        discountMap.set(
          sf.student_id,
          (discountMap.get(sf.student_id) || 0) +
            Number(sf.discount_amount || 0),
        );
      }
      for (const entry of openingBalances || []) {
        if (
          !String(entry.fee_type_name || "").startsWith("Class Fee — ") &&
          /remaining balance|outstanding balance forward/i.test(
            entry.fee_type_name || "",
          )
        ) {
          balanceMap.set(
            entry.student_id,
            (balanceMap.get(entry.student_id) || 0) + Number(entry.amount || 0),
          );
        }
      }
      return {
        students: studentList.map((s: any) => ({
          ...s,
          parent_name: s.parent_name ?? null,
          parent_phone: s.parent_phone ?? null,
          current_fees_owed: balanceMap.has(s.student_id)
            ? (balanceMap.get(s.student_id) as number)
            : Number(s.current_fees_owed || 0),
          discount_amount: discountMap.get(s.student_id) || 0,
        })),
        total: count || 0,
        page,
        pageSize,
      };
    }
    return {
      students: studentList.map((student: any) => ({
        ...student,
        parent_name: student.parent_name ?? null,
        parent_phone: student.parent_phone ?? null,
      })),
      total: count || 0,
      page,
      pageSize,
    };
  },
  async getAllUnpaginated(filters?: { search?: string; class?: string }) {
    const pageSize = 1000;
    const students: any[] = [];
    for (let from = 0; ; from += pageSize) {
      let query = supabase
        .from("students")
        .select("*")
        .order("name")
        .order("student_id")
        .range(from, from + pageSize - 1);
      const searchTokens =
        filters?.search?.trim().split(/\s+/).filter(Boolean) || [];
      for (const token of searchTokens) {
        const escaped = token.replace(/[\\%_]/g, "\\$&");
        query = query.or(
          `name.ilike.%${escaped}%,student_id.ilike.%${escaped}%`,
        );
      }
      if (filters?.class && filters.class !== "all")
        query = query.eq("student_class", filters.class);
      const { data, error } = await query;
      if (error) throw error;
      students.push(...(data || []));
      if (!data || data.length < pageSize) break;
    }
    return students.map((student) => ({
      ...student,
      parent_name: student.parent_name ?? null,
      parent_phone: student.parent_phone ?? null,
    }));
  },
  async getClasses(): Promise<string[]> {
    // Always read from the master class list in settings, not from student records.
    // This ensures deleted classes disappear from all dropdowns immediately after saving settings.
    const { data } = await supabase
      .from("school_settings")
      .select("class_list")
      .eq("id", 1)
      .maybeSingle();
    const raw =
      data?.class_list ||
      localStorage.getItem(LS_CLASSES) ||
      DEFAULT_CLASS_LIST;
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0)
        return parsed.sort() as string[];
    } catch {
      /* fall through to student-record fallback */
    }
    // Fallback: derive from existing student records if settings unavailable
    const { data: students } = await supabase
      .from("students")
      .select("student_class");
    return [...new Set((students || []).map((s: any) => s.student_class))]
      .filter(Boolean)
      .sort() as string[];
  },
  async getById(id: string) {
    const { data, error } = await supabase
      .from("students")
      .select("*")
      .eq("student_id", id)
      .maybeSingle();
    if (error) throw error;
    return data;
  },
  async create(
    data: {
      studentId?: string;
      name: string;
      studentClass: string;
      feesOwed?: number;
      admissionType?: "Returning" | "New";
      studentStatus?: "Day" | "Boarding";
      applicantId?: number;
      departmentStream?: string | null;
      firstName?: string;
      lastName?: string;
      parentName?: string;
      parentPhone?: string;
    },
    options: { autoAssignFees?: boolean } = {},
  ) {
    let parentName = data.parentName;
    let parentPhone = data.parentPhone;
    if (
      data.applicantId !== undefined &&
      (parentName === undefined || parentPhone === undefined)
    ) {
      const { data: applicant, error } = await supabase
        .from("applicants")
        .select("parent_name, parent_phone")
        .eq("id", data.applicantId)
        .maybeSingle();
      if (error) return { success: false, error: error.message };
      if (!applicant)
        return { success: false, error: "Applicant not found for enrollment" };
      parentName ??= applicant.parent_name ?? undefined;
      parentPhone ??= applicant.parent_phone ?? undefined;
    }
    let id = data.studentId;
    if (!id) {
      const { data: all } = await supabase
        .from("students")
        .select("student_id");
      const maxId = (all || []).reduce((max: number, s: any) => {
        const raw = s.student_id.replace(/^OIS-|^STU-/, "");
        const n = parseInt(raw);
        return !isNaN(n) && n > max ? n : max;
      }, 0);
      id = "OIS-" + String(maxId + 1).padStart(3, "0");
    }
    // Try with student_status + applicant_id first, fall back progressively if columns missing
    const base = {
      student_id: id,
      name: data.name,
      student_class: data.studentClass,
      current_fees_owed: data.feesOwed || 0,
      admission_type: data.admissionType || "Returning",
    };
    const identity = {
      ...(data.firstName !== undefined ? { first_name: data.firstName } : {}),
      ...(data.lastName !== undefined ? { last_name: data.lastName } : {}),
      ...(parentName !== undefined
        ? { parent_name: parentName.trim() || null }
        : {}),
      ...(parentPhone !== undefined
        ? { parent_phone: parentPhone.trim() || null }
        : {}),
    };
    const identityWithoutParentName = { ...identity };
    delete (identityWithoutParentName as Record<string, unknown>).parent_name;
    const withIdentity = { ...base, ...identity };
    const withStatus = { ...base, student_status: data.studentStatus || "Day" };
    const withIdentityStatus = {
      ...withIdentity,
      student_status: data.studentStatus || "Day",
    };
    const withStream = {
      ...withStatus,
      department_stream: data.departmentStream || null,
    };
    const withIdentityStream = {
      ...withIdentityStatus,
      department_stream: data.departmentStream || null,
    };
    const withIdentityApplicant = {
      ...withIdentityStream,
      applicant_id: data.applicantId,
    };
    const withIdentityWithoutParentName = {
      ...base,
      ...identityWithoutParentName,
    };
    const withIdentityStatusWithoutParentName = {
      ...withIdentityWithoutParentName,
      student_status: data.studentStatus || "Day",
    };
    const withIdentityStreamWithoutParentName = {
      ...withIdentityStatusWithoutParentName,
      department_stream: data.departmentStream || null,
    };
    const withIdentityApplicantWithoutParentName = {
      ...withIdentityStreamWithoutParentName,
      applicant_id: data.applicantId,
    };
    const hasExtendedFields =
      Object.keys(identity).length > 0 ||
      data.studentStatus !== undefined ||
      data.departmentStream !== undefined ||
      data.applicantId !== undefined;
    if (!hasExtendedFields) {
      const { error } = await supabase.from("students").insert(base);
      if (error) return { success: false, error: error.message };
    } else {
      const insertVariants = [
        ...(data.applicantId ? [withIdentityApplicant] : []),
        withIdentityStream,
        withIdentityStatus,
        withIdentity,
        ...(data.applicantId ? [withIdentityApplicantWithoutParentName] : []),
        withIdentityStreamWithoutParentName,
        withIdentityStatusWithoutParentName,
        withIdentityWithoutParentName,
        withStream,
        withStatus,
        base,
      ];
      let insertError: { message: string } | null = null;
      let insertSuccess = false;
      for (const payload of insertVariants) {
        const { error } = await supabase.from("students").insert(payload);
        if (!error) {
          insertSuccess = true;
          break;
        }
        insertError = error;
      }
      if (!insertSuccess)
        return {
          success: false,
          error: insertError?.message || "Failed to create student",
        };
    }

    // Automatically assign matching Fee Types to new student's ledger (no manual clicks needed)
    if (options.autoAssignFees !== false) {
      await studentFeeAPI.autoAssignFeesForStudent(id);
    }

    return { success: true, studentId: id };
  },
  async update(
    id: string,
    data: {
      name: string;
      studentClass: string;
      admissionType?: "Returning" | "New";
      studentStatus?: "Day" | "Boarding";
      departmentStream?: string | null;
      parentName?: string;
      parentPhone?: string;
    },
    options: { syncFees?: boolean } = {},
  ) {
    // Fetch previous student record to detect class or status changes (mid-term swaps)
    const { data: prevStudent, error: previousStudentError } = await supabase
      .from("students")
      .select("student_class, student_status")
      .eq("student_id", id)
      .maybeSingle();
    if (previousStudentError) throw previousStudentError;

    const base = {
      name: data.name,
      student_class: data.studentClass,
      admission_type: data.admissionType,
      updated_at: new Date().toISOString(),
      ...(data.parentName !== undefined
        ? { parent_name: data.parentName.trim() || null }
        : {}),
      ...(data.parentPhone !== undefined
        ? { parent_phone: data.parentPhone.trim() || null }
        : {}),
    };
    const baseWithoutParentName = { ...base };
    delete (baseWithoutParentName as Record<string, unknown>).parent_name;
    const withStatus = { ...base, student_status: data.studentStatus };
    const withStatusWithoutParentName = {
      ...baseWithoutParentName,
      student_status: data.studentStatus,
    };
    const withStream = {
      ...withStatus,
      ...(data.departmentStream !== undefined
        ? { department_stream: data.departmentStream }
        : {}),
    };
    const withStreamWithoutParentName = {
      ...withStatusWithoutParentName,
      ...(data.departmentStream !== undefined
        ? { department_stream: data.departmentStream }
        : {}),
    };
    const updateVariants =
      data.studentStatus !== undefined || data.departmentStream !== undefined
        ? [
            withStream,
            withStreamWithoutParentName,
            withStatus,
            withStatusWithoutParentName,
            base,
            baseWithoutParentName,
          ]
        : [base, baseWithoutParentName];
    let updateError: { message: string } | null = null;
    for (const payload of updateVariants) {
      const { error } = await supabase
        .from("students")
        .update(payload)
        .eq("student_id", id);
      if (!error) {
        updateError = null;
        break;
      }
      updateError = error;
    }
    if (updateError) throw updateError;

    // Automatically handle Mid-Term Swap if class or housing status changed
    if (prevStudent && options.syncFees !== false) {
      const classChanged = prevStudent.student_class !== data.studentClass;
      const statusChanged =
        data.studentStatus !== undefined &&
        prevStudent.student_status !== data.studentStatus;
      if (classChanged || statusChanged) {
        await studentFeeAPI.handleMidTermSwap({
          studentId: id,
          prevClass: prevStudent.student_class,
          newClass: data.studentClass,
          prevStatus: prevStudent.student_status,
          newStatus: data.studentStatus,
        });
      }
    }

    return { success: true };
  },
  async delete(id: string) {
    const { error } = await supabase
      .from("students")
      .delete()
      .eq("student_id", id);
    if (error) throw error;
    return { success: true };
  },
  async renameClass(oldName: string, newName: string) {
    const { error } = await supabase
      .from("students")
      .update({ student_class: newName })
      .eq("student_class", oldName);
    if (error) throw error;
    return { success: true };
  },
  async bulkImport(students: any[], options?: { parentOnly?: boolean }) {
    const batchSize = 25;
    const batches = <T>(rows: T[]) => {
      const result: T[][] = [];
      for (let index = 0; index < rows.length; index += batchSize) {
        result.push(rows.slice(index, index + batchSize));
      }
      return result;
    };
    const isParentContactOnly = (student: any) =>
      Boolean(
        student.student_id &&
        !student.name &&
        !student.student_class &&
        (String(student.parent_name || "").trim() ||
          String(student.parent_phone || "").trim()),
      );
    const parentUpdates = options?.parentOnly
      ? students
      : students.filter(isParentContactOnly);
    const fullImports = options?.parentOnly
      ? []
      : students.filter((student) => !isParentContactOnly(student));

    if (parentUpdates.length > 0) {
      if (
        parentUpdates.some(
          (student) =>
            !student.student_id ||
            (!String(student.parent_name || "").trim() &&
              !String(student.parent_phone || "").trim()),
        )
      ) {
        return {
          success: false,
          error:
            "Parent contact updates require a student ID and a parent name or phone.",
        };
      }

      for (const batch of batches(parentUpdates)) {
        const results = await Promise.all(
          batch.map((student) => {
            const updates: {
              parent_name?: string;
              parent_phone?: string;
              updated_at: string;
            } = { updated_at: new Date().toISOString() };
            const parentName = String(student.parent_name || "").trim();
            const parentPhone = String(student.parent_phone || "").trim();
            if (parentName) updates.parent_name = parentName;
            if (parentPhone) updates.parent_phone = parentPhone;
            return supabase
              .from("students")
              .update(updates)
              .eq("student_id", student.student_id);
          }),
        );
        const failed = results.find((result) => result.error);
        if (failed?.error)
          return { success: false, error: failed.error.message };
      }
    }

    if (fullImports.length === 0)
      return { success: true, count: parentUpdates.length };

    // If any row lacks a student_id, generate sequential OIS-XXX IDs from the current max
    const needsId = fullImports.some((s) => !s.student_id);
    let nextId = 1;
    if (needsId) {
      const { data: all } = await supabase
        .from("students")
        .select("student_id");
      const maxId = (all || []).reduce((max: number, s: any) => {
        const raw = String(s.student_id).replace(/^OIS-|^STU-/i, "");
        const n = parseInt(raw);
        return !isNaN(n) && n > max ? n : max;
      }, 0);
      nextId = maxId + 1;
    }
    const rows = fullImports.map((s) => {
      let id = s.student_id || "";
      if (!id) id = "OIS-" + String(nextId++).padStart(3, "0");
      return {
        student_id: id,
        name: String(s.name).trim(),
        student_class: String(s.student_class).trim(),
        current_fees_owed: Number(s.fees_owed) || 0,
        parent_name:
          typeof s.parent_name === "string"
            ? s.parent_name.trim() || null
            : null,
        parent_phone:
          typeof s.parent_phone === "string"
            ? s.parent_phone.trim() || null
            : null,
        admission_type: "Returning",
      };
    });
    for (const batch of batches(rows)) {
      const { error } = await supabase
        .from("students")
        .upsert(batch, { onConflict: "student_id" });
      if (error) return { success: false, error: error.message };

      // Automatically assign matching Fee Types to each imported student.
      await Promise.all(
        batch.map(async (row) => {
          try {
            await studentFeeAPI.autoAssignFeesForStudent(row.student_id);
          } catch (e) {
            console.warn(
              `Auto-assign fees failed for imported student ${row.student_id}:`,
              e,
            );
          }
        }),
      );
    }
    return { success: true, count: rows.length + parentUpdates.length };
  },
  async getHistory(studentId: string) {
    const { data, error } = await supabase
      .from("transactions")
      .select(
        "*, transaction_items(quantity, unit_price, total_price, inventory(item_name)), fee_types(name)",
      )
      .eq("student_id", studentId)
      .neq("status", "VOIDED")
      .order("timestamp", { ascending: false });
    if (error) throw error;
    return (data || []).map((t: any) => ({
      ...t,
      items_summary:
        t.transaction_items
          ?.map((ti: any) => `${ti.inventory?.item_name} (x${ti.quantity})`)
          .join(", ") || null,
      fee_name: t.fee_types?.name || null,
    }));
  },
};

// ─── INVENTORY CATEGORIES ─────────────────────────────────────────────────────
export const categoryAPI = {
  async getAll() {
    const { data, error } = await supabase
      .from("inventory_categories")
      .select("*")
      .order("name");
    if (error) throw error;
    return data || [];
  },
  async create(name: string, color: string) {
    const { error } = await supabase
      .from("inventory_categories")
      .insert({ name, color });
    if (error) return { success: false, error: error.message };
    return { success: true };
  },
  async update(id: number, name: string, color: string) {
    const { error } = await supabase
      .from("inventory_categories")
      .update({ name, color })
      .eq("id", id);
    if (error) throw error;
    return { success: true };
  },
  async delete(id: number) {
    const { error } = await supabase
      .from("inventory_categories")
      .delete()
      .eq("id", id);
    if (error) throw error;
    return { success: true };
  },
};

// ─── INVENTORY ────────────────────────────────────────────────────────────────
export const inventoryAPI = {
  async changeStock(
    id: number,
    quantityChanged: number,
    changeType: "RESTOCK" | "SALE" | "RETURN" | "ADJUSTMENT" | "DAMAGE",
    notes?: string,
  ) {
    let performedBy = "Unknown";
    try {
      const user = JSON.parse(localStorage.getItem("pos_user") || "null");
      performedBy = user?.username || user?.role || performedBy;
    } catch {
      // Keep the audit event even if the local user record is malformed.
    }
    const { data, error } = await supabase.rpc("change_inventory_stock", {
      p_item_id: id,
      p_quantity_changed: quantityChanged,
      p_change_type: changeType,
      p_notes: notes?.trim() || null,
      p_performed_by: performedBy,
    });
    if (error) throw error;
    return data;
  },
  async getStockHistory(id: number) {
    const { data, error } = await supabase
      .from("inventory_logs")
      .select("*")
      .eq("item_id", id)
      .order("timestamp", { ascending: false });
    if (error) throw error;
    return data || [];
  },
  async getAll(filters?: {
    search?: string;
    lowStock?: boolean;
    categoryId?: number | null;
    activeOnly?: boolean;
    archivedOnly?: boolean;
  }) {
    const buildQuery = (withActive: boolean) => {
      let q = supabase
        .from("inventory")
        .select("*, inventory_categories(name, color)")
        .order("item_name");
      if (filters?.search)
        q = q.or(
          `item_name.ilike.%${filters.search}%,barcode.ilike.%${filters.search}%`,
        );
      if (filters?.lowStock) q = q.lte("stock_quantity", 10);
      if (filters?.categoryId) q = q.eq("category_id", filters.categoryId);
      if (withActive && filters?.activeOnly) q = q.eq("is_active", true);
      if (withActive && filters?.archivedOnly) q = q.eq("is_active", false);
      return q;
    };
    let { data, error } = await buildQuery(true);
    if (error && error.message?.includes("is_active"))
      ({ data, error } = await buildQuery(false));
    if (error) throw error;
    return (data || []).map((i: any) => ({
      ...i,
      is_active: i.is_active !== false,
      category_name: i.inventory_categories?.name || null,
      category_color: i.inventory_categories?.color || null,
      applicable_classes:
        Array.isArray(i.applicable_classes) && i.applicable_classes.length > 0
          ? i.applicable_classes
          : ["All"],
    }));
  },
  async getById(id: number) {
    const { data, error } = await supabase
      .from("inventory")
      .select("*")
      .eq("item_id", id)
      .maybeSingle();
    if (error) throw error;
    return data;
  },
  // Live stock lookup for a set of item ids — used to guard bundle checkout
  // against selling items that are actually out of stock.
  async getStockLevels(itemIds: number[]): Promise<Record<number, number>> {
    if (!itemIds || itemIds.length === 0) return {};
    const uniqueIds = Array.from(new Set(itemIds));
    const { data, error } = await supabase
      .from("inventory")
      .select("item_id, stock_quantity")
      .in("item_id", uniqueIds);
    if (error) throw error;
    const map: Record<number, number> = {};
    for (const row of data || []) {
      map[row.item_id] = Number(row.stock_quantity) || 0;
    }
    return map;
  },
  async getByBarcode(barcode: string) {
    const { data, error } = await supabase
      .from("inventory")
      .select("*")
      .eq("barcode", barcode)
      .maybeSingle();
    if (error) throw error;
    return data;
  },
  async create(data: {
    itemName: string;
    costPrice: number;
    sellingPrice: number;
    stockQuantity?: number;
    barcode?: string;
    categoryId?: number | null;
    applicableClasses?: string[];
  }) {
    const classes =
      data.applicableClasses && data.applicableClasses.length > 0
        ? data.applicableClasses
        : ["All"];
    // Try with applicable_classes first; fall back gracefully if column not yet in schema
    const insertRow: any = {
      item_name: data.itemName,
      cost_price: data.costPrice,
      selling_price: data.sellingPrice,
      stock_quantity: data.stockQuantity || 0,
      barcode: data.barcode || null,
      category_id: data.categoryId || null,
      applicable_classes: classes,
    };
    let { data: item, error } = await supabase
      .from("inventory")
      .insert(insertRow)
      .select("item_id")
      .single();
    // Graceful fallback: if column doesn't exist, retry without it
    if (error && error.message?.includes("applicable_classes")) {
      const { applicable_classes: _skip, ...fallbackRow } = insertRow;
      ({ data: item, error } = await supabase
        .from("inventory")
        .insert(fallbackRow)
        .select("item_id")
        .single());
    }
    if (error) return { success: false, error: error.message };
    return { success: true, itemId: item.item_id };
  },
  async update(
    id: number,
    data: {
      itemName: string;
      costPrice: number;
      sellingPrice: number;
      barcode?: string;
      categoryId?: number | null;
      applicableClasses?: string[];
    },
  ) {
    const updateData: any = {
      item_name: data.itemName,
      cost_price: data.costPrice,
      selling_price: data.sellingPrice,
      barcode: data.barcode || null,
      category_id: data.categoryId || null,
    };
    if (data.applicableClasses !== undefined) {
      updateData.applicable_classes =
        data.applicableClasses.length > 0 ? data.applicableClasses : ["All"];
    }

    let { error } = await supabase
      .from("inventory")
      .update(updateData)
      .eq("item_id", id);

    // Graceful fallback: if column doesn't exist, retry without it
    if (error && error.message?.includes("applicable_classes")) {
      delete updateData.applicable_classes;
      ({ error } = await supabase
        .from("inventory")
        .update(updateData)
        .eq("item_id", id));
    }

    if (error) throw error;
    return { success: true };
  },
  async adjustStock(id: number, quantity: number, reason: string) {
    if (quantity !== 0)
      await this.changeStock(id, quantity, "ADJUSTMENT", reason);
    return { success: true };
  },
  async setStock(id: number, newQty: number) {
    const { data: item } = await supabase
      .from("inventory")
      .select("stock_quantity")
      .eq("item_id", id)
      .single();
    if (!item) throw new Error("Item not found");
    const diff = newQty - Number(item.stock_quantity);
    if (diff !== 0)
      await this.changeStock(
        id,
        diff,
        diff > 0 ? "RESTOCK" : "ADJUSTMENT",
        "Admin stock override",
      );
    return { success: true };
  },
  async bulkImport(items: any[]) {
    const genBarcode = () =>
      String(Math.floor(Math.random() * 900000000000) + 100000000000);
    const rows = items.map((i) => ({
      item_name: i.item_name,
      barcode: i.barcode || genBarcode(),
      cost_price: Number(i.cost_price) || 0,
      selling_price: Number(i.selling_price) || 0,
      stock_quantity: Number(i.stock_quantity) || 0,
    }));
    const { error } = await supabase
      .from("inventory")
      .upsert(rows, { onConflict: "barcode" });
    if (error) return { success: false, error: error.message };
    return { success: true, count: rows.length };
  },
  async smartDelete(
    id: number,
  ): Promise<{ deleted: boolean; archived: boolean; error?: string }> {
    try {
      const { data: history } = await supabase
        .from("transaction_items")
        .select("id")
        .eq("item_id", id)
        .limit(1);
      if (history && history.length > 0) {
        const { error } = await supabase
          .from("inventory")
          .update({ is_active: false })
          .eq("item_id", id);
        if (error)
          return { deleted: false, archived: false, error: error.message };
        return { deleted: false, archived: true };
      } else {
        const { error } = await supabase
          .from("inventory")
          .delete()
          .eq("item_id", id);
        if (error)
          return { deleted: false, archived: false, error: error.message };
        return { deleted: true, archived: false };
      }
    } catch (e) {
      return { deleted: false, archived: false, error: (e as Error).message };
    }
  },
};

// ─── FEE TYPES ────────────────────────────────────────────────────────────────
export const feeTypeAPI = {
  async getAll(session?: string) {
    let q = supabase
      .from("fee_types")
      .select("*")
      .order("created_at", { ascending: false });
    if (session) q = q.eq("academic_session", session);
    const { data, error } = await q;
    if (error) throw error;
    return data || [];
  },
  async getByClass(studentClass: string) {
    // Get fee types applicable to a class (class_filter matches OR is null=all)
    const { data, error } = await supabase
      .from("fee_types")
      .select("*")
      .or(`class_filter.eq.${studentClass},class_filter.is.null`);
    if (error) throw error;
    return data || [];
  },
  async create(data: {
    name: string;
    description?: string;
    academicSession: string;
    term?: string;
    amount: number;
    classFilter?: string;
    feeCategory?: "standard" | "registration";
    applicableTo?: string;
  }) {
    const payload = {
      name: data.name,
      description: data.description || null,
      academic_session: data.academicSession,
      term: data.term || null,
      amount: data.amount,
      class_filter: data.classFilter || null,
      fee_category: data.feeCategory || "standard",
      applicable_to: data.applicableTo || "All Students",
    };
    const { data: res, error } = await supabase
      .from("fee_types")
      .insert(payload)
      .select("id")
      .single();
    if (error) return { success: false, error: error.message };
    return { success: true, id: (res as any).id };
  },
  async update(
    id: number,
    data: {
      name: string;
      description?: string;
      amount: number;
      classFilter?: string;
      feeCategory?: "standard" | "registration";
      applicableTo?: string;
      amountScope?: "grandfather" | "retroactive";
    },
  ) {
    const { data: previousFee, error: previousFeeError } = await supabase
      .from("fee_types")
      .select("name, amount")
      .eq("id", id)
      .maybeSingle();
    if (previousFeeError) throw previousFeeError;
    if (!previousFee) throw new Error("Fee type not found");

    const base = {
      name: data.name,
      description: data.description || null,
      amount: data.amount,
      class_filter: data.classFilter || null,
      fee_category: data.feeCategory || "standard",
    };
    const withApplicable = {
      ...base,
      applicable_to: data.applicableTo || "All Students",
    };
    const { error: e1 } = await supabase
      .from("fee_types")
      .update(withApplicable)
      .eq("id", id);
    if (e1) {
      const { error: e2 } = await supabase
        .from("fee_types")
        .update(base)
        .eq("id", id);
      if (e2) throw e2;
    }

    const affectedStudentIds = new Set<string>();
    const oldAmount = Number(previousFee.amount || 0);
    const amountDelta = Number(data.amount) - oldAmount;
    if (data.amountScope === "retroactive" && amountDelta !== 0) {
      const { data: assignedRows, error: assignedError } = await supabase
        .from("student_fees")
        .select("id, student_id, amount_due")
        .eq("fee_type_id", id);
      if (assignedError) throw assignedError;

      const rows = assignedRows || [];
      for (const row of rows) {
        affectedStudentIds.add(row.student_id);
        const { error: adjustmentError } = await supabase
          .from("student_fees")
          .update({
            amount_due: Math.max(0, Number(row.amount_due || 0) + amountDelta),
          })
          .eq("id", row.id);
        if (adjustmentError) throw adjustmentError;
      }

      const adjustmentLabel = `Fee Adjustment: ${data.name} price updated from ₦${oldAmount.toLocaleString("en-NG", { maximumFractionDigits: 2 })} to ₦${Number(data.amount).toLocaleString("en-NG", { maximumFractionDigits: 2 })}`;
      await ledgerAPI.recordFeeAdjustments(
        rows.map((row: any) => row.student_id),
        adjustmentLabel,
        Math.abs(amountDelta),
        amountDelta > 0 ? "debit" : "credit",
      );
    }

    // ── Prune stale assignments ────────────────────────────────────────────
    // After changing a fee type's class_filter / applicable_to / fee_category,
    // delete any UNPAID student_fees rows for students who no longer qualify
    // under the new criteria.  Fully-paid (or over-paid) rows are preserved
    // as historical payment records.
    const newClassFilter = data.classFilter || null;
    const newApplicableTo = data.applicableTo || "All Students";
    const newFeeCategory = data.feeCategory || "standard";
    const { data: assignedRows, error: assignedRowsError } = await supabase
      .from("student_fees")
      .select(
        "id, student_id, amount_due, amount_paid, students(student_class, student_status, admission_type)",
      )
      .eq("fee_type_id", id);
    if (assignedRowsError) throw assignedRowsError;

    const staleIds: number[] = [];
    for (const sf of assignedRows || []) {
      if (Number(sf.amount_due) <= Number(sf.amount_paid)) continue;
      const student = sf.students as any;
      if (!student) {
        staleIds.push(sf.id);
        affectedStudentIds.add(sf.student_id);
        continue;
      }

      if (newClassFilter) {
        const classList = newClassFilter
          .split(",")
          .map((className: string) => className.trim());
        if (!classList.includes(student.student_class)) {
          staleIds.push(sf.id);
          affectedStudentIds.add(sf.student_id);
          continue;
        }
      }
      if (newApplicableTo === "Day" && student.student_status !== "Day") {
        staleIds.push(sf.id);
        affectedStudentIds.add(sf.student_id);
        continue;
      }
      if (
        newApplicableTo === "Boarding" &&
        student.student_status !== "Boarding"
      ) {
        staleIds.push(sf.id);
        affectedStudentIds.add(sf.student_id);
        continue;
      }
      if (newFeeCategory === "standard" && student.admission_type === "New") {
        staleIds.push(sf.id);
        affectedStudentIds.add(sf.student_id);
      }
    }

    if (staleIds.length > 0) {
      const { error: deleteError } = await supabase
        .from("student_fees")
        .delete()
        .in("id", staleIds);
      if (deleteError) throw deleteError;
    }

    for (const studentId of affectedStudentIds) {
      await ledgerAPI.syncStudentFeeBalances(studentId);
      await studentFeeAPI.syncStudentOwedBalance(studentId);
    }

    return { success: true };
  },
  async delete(id: number) {
    const { data: assignedFees, error: assignedFeesError } = await supabase
      .from("student_fees")
      .select("student_id")
      .eq("fee_type_id", id);
    if (assignedFeesError) throw assignedFeesError;

    const { error } = await supabase.from("fee_types").delete().eq("id", id);
    if (error) throw error;

    for (const studentId of new Set(
      (assignedFees || []).map((fee: any) => fee.student_id),
    )) {
      await ledgerAPI.syncStudentFeeBalances(studentId);
      await studentFeeAPI.syncStudentOwedBalance(studentId);
    }
    return { success: true };
  },
  async archiveFeeType(
    id: number,
  ): Promise<{ success: boolean; error?: string }> {
    const { error } = await supabase
      .from("fee_types")
      .update({
        fee_category: "archived",
        applicable_to: "None",
        class_filter: "__ARCHIVED__",
      })
      .eq("id", id);
    if (error) return { success: false, error: error.message };
    return { success: true };
  },
  async wipeUnpaidAndCascade(id: number): Promise<{
    success: boolean;
    error?: string;
    studentsAffected: number;
    wipedAmount: number;
  }> {
    const { data: sfRows, error: sfErr } = await supabase
      .from("student_fees")
      .select("id, student_id, amount_due, amount_paid")
      .eq("fee_type_id", id);
    if (sfErr)
      return {
        success: false,
        error: sfErr.message,
        studentsAffected: 0,
        wipedAmount: 0,
      };

    let wipedAmount = 0;
    const studentsToUpdate = new Set<string>();
    const zeroPaymentRows: any[] = [];
    const paidRows: any[] = [];

    for (const sf of sfRows || []) {
      const amountDue = Number(sf.amount_due || 0);
      const amountPaid = Number(sf.amount_paid || 0);
      if (amountPaid > 0) {
        paidRows.push(sf);
        const unpaidDebit = Math.max(0, amountDue - amountPaid);
        if (unpaidDebit > 0) {
          wipedAmount += unpaidDebit;
          studentsToUpdate.add(sf.student_id);
        }
      } else {
        zeroPaymentRows.push(sf);
        const unpaidDebit = Math.max(0, amountDue);
        wipedAmount += unpaidDebit;
        if (unpaidDebit > 0) studentsToUpdate.add(sf.student_id);
      }
    }

    for (const sf of paidRows) {
      if (Number(sf.amount_due || 0) <= Number(sf.amount_paid || 0)) continue;
      const { error: updateError } = await supabase
        .from("student_fees")
        .update({ amount_due: Number(sf.amount_paid) })
        .eq("id", sf.id);
      if (updateError)
        return {
          success: false,
          error: updateError.message,
          studentsAffected: 0,
          wipedAmount: 0,
        };
    }

    if (zeroPaymentRows.length > 0) {
      const { error: unpaidDeleteError } = await supabase
        .from("student_fees")
        .delete()
        .in(
          "id",
          zeroPaymentRows.map((row) => row.id),
        );
      if (unpaidDeleteError)
        return {
          success: false,
          error: unpaidDeleteError.message,
          studentsAffected: 0,
          wipedAmount: 0,
        };
    }

    for (const studentId of studentsToUpdate) {
      await studentFeeAPI.syncStudentOwedBalance(studentId);
    }

    // Deleting the fee type cascades to paid ledger rows, so archive instead.
    const { error: delErr } =
      paidRows.length > 0
        ? await supabase
            .from("fee_types")
            .update({
              fee_category: "archived",
              applicable_to: "None",
              class_filter: "__ARCHIVED__",
            })
            .eq("id", id)
        : await supabase.from("fee_types").delete().eq("id", id);
    if (delErr)
      return {
        success: false,
        error: delErr.message,
        studentsAffected: studentsToUpdate.size,
        wipedAmount,
      };

    return {
      success: true,
      studentsAffected: studentsToUpdate.size,
      wipedAmount,
    };
  },
  async cascadeDelete(
    id: number,
  ): Promise<{ success: boolean; error?: string; studentsAffected: number }> {
    const res = await this.wipeUnpaidAndCascade(id);
    return {
      success: res.success,
      error: res.error,
      studentsAffected: res.studentsAffected,
    };
  },
  // Assign a fee type to students; for 'standard' fees, exclude 'New' admission students
  async assignToStudents(
    feeTypeId: number,
    amount: number,
    classFilter?: string,
    specificStudentId?: string,
    feeCategory: "standard" | "registration" = "standard",
    applicableTo?: string,
  ) {
    const { data: ft, error: feeTypeError } = await supabase
      .from("fee_types")
      .select("*")
      .eq("id", feeTypeId)
      .maybeSingle();
    if (feeTypeError) throw feeTypeError;
    if (!ft || ft.fee_category === "archived") {
      return {
        success: false,
        error: "Fee type is inactive or archived",
        count: 0,
      };
    }

    let query = supabase.from("students").select("student_id");

    if (specificStudentId) {
      query = query.eq("student_id", specificStudentId);
      // Even for a named student, respect housing tier — a Boarding fee must
      // never land on a Day student (and vice-versa).
      if (applicableTo === "Day") query = query.eq("student_status", "Day");
      else if (applicableTo === "Boarding")
        query = query.eq("student_status", "Boarding");
    } else {
      if (classFilter) {
        // class_filter in fee_types is a comma-separated list; match strictly —
        // only assign to a class that is explicitly listed, never via wildcard.
        const classList = classFilter.split(",").map((c) => c.trim());
        query = query.in("student_class", classList);
      }
      // Standard fees do NOT apply to 'New' students
      if (feeCategory === "standard")
        query = query.eq("admission_type", "Returning");
      // Filter by student housing tier — strict match, no bleed-over
      if (applicableTo === "Day") query = query.eq("student_status", "Day");
      else if (applicableTo === "Boarding")
        query = query.eq("student_status", "Boarding");
    }

    const { data: students, error: studentsError } = await query;
    if (studentsError) throw studentsError;
    if (!students || students.length === 0) return { success: true, count: 0 };

    // SAFEGUARD: check which students already have this fee type assigned
    // so we never double-increment current_fees_owed
    const { data: existing, error: existingError } = await supabase
      .from("student_fees")
      .select("student_id")
      .eq("fee_type_id", feeTypeId);
    if (existingError) throw existingError;
    const alreadyAssigned = new Set(
      (existing || []).map((sf: any) => sf.student_id),
    );

    const rows = students.map((s: any) => ({
      student_id: s.student_id,
      fee_type_id: feeTypeId,
      amount_due: amount,
      amount_paid: 0,
    }));
    const { error } = await supabase.from("student_fees").upsert(rows, {
      onConflict: "student_id,fee_type_id",
      ignoreDuplicates: true,
    });
    if (error) throw error;

    const newlyAssigned = students.filter(
      (student: any) => !alreadyAssigned.has(student.student_id),
    );
    for (const student of students) {
      await ledgerAPI.syncStudentFeeBalances(student.student_id);
      await studentFeeAPI.syncStudentOwedBalance(student.student_id);
    }

    return { success: true, count: newlyAssigned.length };
  },
};

// ─── STUDENT FEE LEDGER ───────────────────────────────────────────────────────
export const studentFeeAPI = {
  async remove(sfId: number, studentId: string) {
    const { error } = await supabase
      .from("student_fees")
      .delete()
      .eq("id", sfId);
    if (error) throw error;
    await ledgerAPI.syncStudentFeeBalances(studentId);
    await studentFeeAPI.syncStudentOwedBalance(studentId);
    return { success: true };
  },
  async applyDiscount(sfId: number, studentId: string, discountAmount: number) {
    const { data: sf, error: feeError } = await supabase
      .from("student_fees")
      .select("student_id, amount_due, amount_paid, discount_amount")
      .eq("id", sfId)
      .single();
    if (feeError) throw feeError;
    if (!sf) return { success: false, error: "Fee record not found" };
    if (sf.student_id !== studentId)
      throw new Error("Discount must be applied to this student's fee.");
    if (!Number.isFinite(discountAmount) || discountAmount <= 0)
      return { success: false, error: "Discount must be greater than zero" };
    if (discountAmount > Number(sf.amount_due) - Number(sf.amount_paid))
      return {
        success: false,
        error: "Discount cannot exceed the remaining fee balance",
      };
    const newAmountDue = Math.max(0, Number(sf.amount_due) - discountAmount);
    const { error } = await supabase
      .from("student_fees")
      .update({
        amount_due: newAmountDue,
        discount_amount: Number(sf.discount_amount || 0) + discountAmount,
      })
      .eq("id", sfId);
    if (error) throw error;
    await ledgerAPI.syncStudentFeeBalances(studentId);
    await studentFeeAPI.syncStudentOwedBalance(studentId);
    return { success: true };
  },
  async getForStudent(studentId: string) {
    const { data, error } = await supabase
      .from("student_fees")
      .select(
        "*, fee_types(name, description, academic_session, fee_category, term)",
      )
      .eq("student_id", studentId)
      .order("created_at", { ascending: false });
    if (error) throw error;
    return (data || []).map((sf: any) => ({
      ...sf,
      fee_name: sf.fee_types?.name || "Unknown",
      fee_description: sf.fee_types?.description || "",
      academic_session: sf.fee_types?.academic_session || "",
      fee_category: sf.fee_types?.fee_category || "standard",
      term: sf.fee_types?.term || null,
      balance: Number(sf.amount_due) - Number(sf.amount_paid),
    }));
  },
  async getOutstandingBreakdown(studentIds: string[]) {
    const breakdowns = new Map<
      string,
      Map<string, { name: string; balance: number }>
    >();
    const batchSize = 200;

    for (
      let batchStart = 0;
      batchStart < studentIds.length;
      batchStart += batchSize
    ) {
      const batch = studentIds.slice(batchStart, batchStart + batchSize);
      const feeRows: any[] = [];
      for (let offset = 0; ; offset += 1000) {
        const { data, error } = await supabase
          .from("student_fees")
          .select("student_id, amount_due, amount_paid, fee_types(name)")
          .in("student_id", batch)
          .range(offset, offset + 999);
        if (error) throw error;
        feeRows.push(...(data || []));
        if (!data || data.length < 1000) break;
      }

      for (const fee of feeRows) {
        const balance = Math.max(
          0,
          Number(fee.amount_due || 0) - Number(fee.amount_paid || 0),
        );
        if (balance <= 0) continue;
        const name = String(fee.fee_types?.name || "Fee").trim();
        const key = name.toLowerCase();
        const studentBreakdown =
          breakdowns.get(fee.student_id) ||
          new Map<string, { name: string; balance: number }>();
        const existing = studentBreakdown.get(key);
        studentBreakdown.set(key, {
          name,
          balance: balance + (existing?.balance || 0),
        });
        breakdowns.set(fee.student_id, studentBreakdown);
      }

      const ledgerRows: any[] = [];
      for (let offset = 0; ; offset += 1000) {
        const { data, error } = await supabase
          .from("ledger_entries")
          .select(
            "student_id, transaction_id, entry_type, fee_type_name, amount",
          )
          .in("student_id", batch)
          .range(offset, offset + 999);
        if (error) throw error;
        ledgerRows.push(...(data || []));
        if (!data || data.length < 1000) break;
      }

      const ledgerBalances = new Map<
        string,
        Map<string, { name: string; balance: number }>
      >();
      for (const entry of ledgerRows) {
        const entryName = String(entry.fee_type_name || "").trim();
        if (!entryName || entryName.startsWith("Class Fee — ")) continue;
        const name = entryName.replace(
          /\s+(Remaining Balance|Outstanding Balance Forward)$/i,
          "",
        );
        const key = name.toLowerCase();
        const studentBalances =
          ledgerBalances.get(entry.student_id) ||
          new Map<string, { name: string; balance: number }>();
        const existing = studentBalances.get(key);
        studentBalances.set(key, {
          name: existing?.name || name,
          balance:
            (existing?.balance || 0) +
            (entry.entry_type === "debit" ? 1 : -1) * Number(entry.amount || 0),
        });
        ledgerBalances.set(entry.student_id, studentBalances);
      }

      const { data: applicants, error: applicantsError } = await supabase
        .from("applicants")
        .select("id, enrolled_student_id")
        .in("enrolled_student_id", batch);
      if (applicantsError) throw applicantsError;
      const studentByApplicantId = new Map(
        (applicants || []).map((applicant: any) => [
          applicant.id,
          applicant.enrolled_student_id,
        ]),
      );
      const transactionSelect =
        "transaction_id, student_id, applicant_id, amount_paid, balance_due, type, status, fee_types(name), bundles(name)";
      const { data: studentTransactions, error: studentTransactionsError } =
        await supabase
          .from("transactions")
          .select(transactionSelect)
          .in("student_id", batch)
          .neq("status", "VOIDED");
      if (studentTransactionsError) throw studentTransactionsError;
      let applicantTransactions: any[] = [];
      if (studentByApplicantId.size > 0) {
        const { data, error } = await supabase
          .from("transactions")
          .select(transactionSelect)
          .in("applicant_id", Array.from(studentByApplicantId.keys()))
          .neq("status", "VOIDED");
        if (error) throw error;
        applicantTransactions = data || [];
      }

      const transactions = new Map<number, any>();
      for (const transaction of [
        ...(studentTransactions || []),
        ...applicantTransactions,
      ]) {
        transactions.set(transaction.transaction_id, transaction);
      }
      for (const transaction of transactions.values()) {
        const studentId =
          transaction.student_id ||
          studentByApplicantId.get(transaction.applicant_id);
        const balanceDue = Number(transaction.balance_due || 0);
        if (!studentId || balanceDue <= 0) continue;
        const hasBalanceEntry = ledgerRows.some(
          (entry) =>
            entry.transaction_id === transaction.transaction_id &&
            entry.entry_type === "debit" &&
            /remaining balance|outstanding balance forward/i.test(
              entry.fee_type_name || "",
            ),
        );
        if (hasBalanceEntry) continue;

        const feeName =
          transaction.fee_types?.name ||
          (transaction.type === "FORM_FEE"
            ? "Form Fee"
            : transaction.type === "ACCEPTANCE_FEE"
              ? "Acceptance Fee"
              : transaction.type === "STORE_PURCHASE"
                ? "Store Purchase"
                : transaction.type === "BUNDLE_PURCHASE" ||
                    transaction.type === "REGISTRATION_PAYMENT"
                  ? `Registration Package — ${transaction.bundles?.name || "Transition Fee"}`
                  : `Admissions Payment - ${transaction.type || "Other"}`);
        const name = `${feeName} Remaining Balance`;
        const key = name.toLowerCase();
        const studentBalances =
          ledgerBalances.get(studentId) ||
          new Map<string, { name: string; balance: number }>();
        const existing = studentBalances.get(key);
        studentBalances.set(key, {
          name: existing?.name || name,
          balance: (existing?.balance || 0) + balanceDue,
        });
        ledgerBalances.set(studentId, studentBalances);
      }

      for (const [studentId, studentLedgerBalances] of ledgerBalances) {
        const studentBreakdown =
          breakdowns.get(studentId) ||
          new Map<string, { name: string; balance: number }>();
        for (const [key, ledgerFee] of studentLedgerBalances) {
          if (studentBreakdown.has(key) || ledgerFee.balance <= 0) continue;
          studentBreakdown.set(key, ledgerFee);
        }
        breakdowns.set(studentId, studentBreakdown);
      }
    }

    return Object.fromEntries(
      Array.from(breakdowns, ([studentId, fees]) => [
        studentId,
        Array.from(fees.values()).sort((a, b) => a.name.localeCompare(b.name)),
      ]),
    );
  },
  // Compute the true balance for one student directly from student_fees rows
  async calculateStudentBalance(studentId: string): Promise<number> {
    const { data, error } = await supabase
      .from("student_fees")
      .select("amount_due, amount_paid")
      .eq("student_id", studentId);
    if (error) throw error;
    return (data || []).reduce(
      (sum: number, sf: any) =>
        sum + Math.max(0, Number(sf.amount_due) - Number(sf.amount_paid)),
      0,
    );
  },

  async assignActiveTermFees(studentId: string) {
    const settings = await settingsAPI.get();
    const activeSession = settings.academic_session || "2026/2027";
    const activeTerm = settings.current_term || "First Term";
    const { data: student, error: studentError } = await supabase
      .from("students")
      .select("student_class, student_status")
      .eq("student_id", studentId)
      .single();
    if (studentError) throw studentError;

    const classFees = await feeTypeAPI.getByClass(student.student_class);
    const applicableFees = classFees.filter((fee: any) => {
      if (fee.fee_category !== "standard") return false;
      if (fee.academic_session !== activeSession) return false;
      if (fee.term && fee.term !== activeTerm) return false;
      if (fee.applicable_to === "Day" && student.student_status !== "Day")
        return false;
      if (
        fee.applicable_to === "Boarding" &&
        student.student_status !== "Boarding"
      )
        return false;
      return true;
    });

    for (const fee of applicableFees) {
      const result = await feeTypeAPI.assignToStudents(
        fee.id,
        Number(fee.amount),
        undefined,
        studentId,
        "standard",
        fee.applicable_to,
      );
      if (!result.success)
        throw new Error(result.error || `Could not assign ${fee.name}`);
    }
    await ledgerAPI.syncStudentFeeBalances(studentId);
    await studentFeeAPI.syncStudentOwedBalance(studentId);
    return { success: true, count: applicableFees.length };
  },

  // Full recalibration pass:
  //  A. Delete orphaned student_fee rows whose fee_type no longer exists.
  //  B. Delete STALE rows: fee_type exists but the student no longer matches its
  //     current class / housing-tier / admission-type criteria (unpaid only).
  //  C. For every fee type, inject any missing student_fees row for qualifying
  //     students so ad-hoc fees are never silently skipped.
  //  D. Recompute current_fees_owed for every student from the now-complete ledger.
  async recalibrateAllBalances(): Promise<{
    updated: number;
    orphansRemoved: number;
    staleRemoved: number;
    feesInjected: number;
  }> {
    // ── 0. Deep clean orphaned / lingering fees first ─────────────────────────
    await this.deepCleanFeeAssignments();

    // ── 1. Load master data ───────────────────────────────────────────────────
    const settings = await settingsAPI.get();
    const currentSession = settings.academic_session || "2026/2027";
    const currentTerm = settings.current_term || "First Term";

    const [
      { data: feeTypes, error: feeTypesError },
      { data: students, error: studentsError },
      { data: allSFs, error: studentFeesError },
    ] = await Promise.all([
      supabase.from("fee_types").select("*"),
      supabase
        .from("students")
        .select(
          "student_id, student_class, student_status, admission_type, current_fees_owed",
        ),
      supabase
        .from("student_fees")
        .select("id, student_id, fee_type_id, amount_due, amount_paid"),
    ]);
    if (feeTypesError) throw feeTypesError;
    if (studentsError) throw studentsError;
    if (studentFeesError) throw studentFeesError;

    const validIds = new Set((feeTypes || []).map((ft: any) => ft.id));
    const feeTypeById = new Map(
      (feeTypes || []).map((feeType: any) => [feeType.id, feeType]),
    );

    // ── 2. Remove rows whose fee_type was deleted entirely ────────────────────
    const orphans = (allSFs || []).filter(
      (sf: any) => !validIds.has(sf.fee_type_id),
    );
    const orphanIds = orphans.map((sf: any) => sf.id);
    if (orphanIds.length > 0) {
      await supabase.from("student_fees").delete().in("id", orphanIds);
    }

    // ── 2.5. Purge stale assignments ──────────────────────────────────────────
    // Build the canonical set of (student_id, fee_type_id) pairs that SHOULD
    // exist given each fee's current criteria. Any UNPAID row outside this set
    // is a leftover from a previous assignment scope — delete it.
    const studentMap = new Map(
      (students || []).map((s: any) => [s.student_id, s]),
    );

    const validPairs = new Set<string>();
    for (const ft of feeTypes || []) {
      if (ft.fee_category === "archived" || ft.class_filter === "__ARCHIVED__")
        continue;
      const appTo: string = ft.applicable_to || "All Students";
      for (const s of students || []) {
        if (ft.class_filter) {
          const classList = ft.class_filter
            .split(",")
            .map((c: string) => c.trim());
          if (!classList.includes(s.student_class)) continue;
        }
        if (appTo === "Day" && s.student_status !== "Day") continue;
        if (appTo === "Boarding" && s.student_status !== "Boarding") continue;
        if (ft.fee_category === "standard" && s.admission_type === "New")
          continue;
        validPairs.add(`${s.student_id}:${ft.id}`);
      }
    }

    // Keep historical and archived charges even when they no longer match current eligibility.
    const staleRows = (allSFs || []).filter((sf: any) => {
      if (!validIds.has(sf.fee_type_id)) return false; // orphan — handled above
      if (!studentMap.has(sf.student_id)) return false; // orphan — handled above
      if (Number(sf.amount_due) <= Number(sf.amount_paid)) return false; // paid — keep history
      const feeType: any = feeTypeById.get(sf.fee_type_id);
      if (!feeType || feeType.fee_category === "archived") return false;
      if (
        (feeType.academic_session &&
          feeType.academic_session !== currentSession) ||
        (feeType.term && feeType.term !== currentTerm)
      )
        return false;
      return !validPairs.has(`${sf.student_id}:${sf.fee_type_id}`);
    });
    const staleIds = staleRows.map((sf: any) => sf.id);
    if (staleIds.length > 0) {
      await supabase.from("student_fees").delete().in("id", staleIds);
    }

    // ── 3. Build lookup of what is still assigned after cleanup ──────────────
    const deletedIds = new Set([...orphanIds, ...staleIds]);
    const assignedSet = new Set(
      (allSFs || [])
        .filter((sf: any) => !deletedIds.has(sf.id))
        .map((sf: any) => `${sf.student_id}:${sf.fee_type_id}`),
    );

    // ── 4. Inject missing ledger rows for ACTIVE term and session only ────────
    let feesInjected = 0;
    for (const ft of feeTypes || []) {
      // Never inject archived or past-session/term fees
      if (ft.fee_category === "archived" || ft.class_filter === "__ARCHIVED__")
        continue;
      if (ft.academic_session && ft.academic_session !== currentSession)
        continue;
      if (ft.term && ft.term !== currentTerm) continue;

      const appTo: string = ft.applicable_to || "All Students";

      const qualifying = (students || []).filter((s: any) => {
        if (ft.class_filter) {
          const classList = ft.class_filter
            .split(",")
            .map((c: string) => c.trim());
          if (!classList.includes(s.student_class)) return false;
        }
        if (appTo === "Day" && s.student_status !== "Day") return false;
        if (appTo === "Boarding" && s.student_status !== "Boarding")
          return false;
        if (ft.fee_category === "standard" && s.admission_type === "New")
          return false;
        return true;
      });

      for (const s of qualifying) {
        const key = `${s.student_id}:${ft.id}`;
        if (!assignedSet.has(key)) {
          const { error } = await supabase.from("student_fees").insert({
            student_id: s.student_id,
            fee_type_id: ft.id,
            amount_due: ft.amount,
            amount_paid: 0,
          });
          if (!error) {
            assignedSet.add(key);
            feesInjected++;
          }
        }
      }
    }

    // ── 5. Re-fetch the now-complete ledger and compute per-student balances ──
    // ── 6. Write corrected balances to every student record ───────────────────
    let updated = 0;
    for (const stu of students || []) {
      await ledgerAPI.syncStudentFeeBalances(stu.student_id);
      const correct = await studentFeeAPI.syncStudentOwedBalance(
        stu.student_id,
      );
      if (Number(stu.current_fees_owed || 0) !== correct) updated++;
    }

    return {
      updated,
      orphansRemoved: orphanIds.length,
      staleRemoved: staleIds.length,
      feesInjected,
    };
  },

  // Returns the total unpaid balance across ALL students from the live ledger.
  async getTotalOutstanding(): Promise<number> {
    const { data, error } = await supabase
      .from("student_fees")
      .select("amount_due, amount_paid");
    if (error) throw error;
    return (data || []).reduce(
      (sum: number, sf: any) =>
        sum + Math.max(0, Number(sf.amount_due) - Number(sf.amount_paid)),
      0,
    );
  },
  async getAll(filters?: { session?: string }) {
    const { data, error } = await supabase
      .from("student_fees")
      .select(
        "*, students(name, student_class, admission_type, student_status), fee_types(name, academic_session, fee_category, term)",
      )
      .order("created_at", { ascending: false });
    if (error) throw error;
    return (data || [])
      .map((sf: any) => ({
        ...sf,
        student_name: sf.students?.name,
        student_class: sf.students?.student_class,
        admission_type: sf.students?.admission_type,
        // Read the live student_status from the DB row rather than hardcoding
        student_status: sf.students?.student_status || "Day",
        fee_name: sf.fee_types?.name,
        academic_session: sf.fee_types?.academic_session,
        term: sf.fee_types?.term || null,
        fee_category: sf.fee_types?.fee_category,
        balance: Number(sf.amount_due) - Number(sf.amount_paid),
      }))
      .filter(
        (sf: any) =>
          !filters?.session || sf.academic_session === filters.session,
      );
  },
  async getLedger(session?: string) {
    const { data, error } = await supabase
      .from("student_fees")
      .select(
        "student_id, amount_due, amount_paid, students(name, student_class, student_status), fee_types(academic_session)",
      );
    if (error) throw error;
    const map = new Map<string, any>();
    for (const sf of data || []) {
      if (
        session &&
        sf.fee_types?.academic_session &&
        sf.fee_types.academic_session !== session
      )
        continue;
      const id = sf.student_id;
      if (!map.has(id))
        map.set(id, {
          student_id: id,
          name: (sf.students as any)?.name || "Unknown",
          student_class: (sf.students as any)?.student_class || "",
          student_status: (sf.students as any)?.student_status || "Day",
          total_billed: 0,
          total_paid: 0,
        });
      const entry = map.get(id)!;
      entry.total_billed += Number(sf.amount_due);
      entry.total_paid += Number(sf.amount_paid);
    }
    return Array.from(map.values())
      .map((e) => ({ ...e, outstanding: e.total_billed - e.total_paid }))
      .sort((a, b) => a.name.localeCompare(b.name));
  },
  async recordPayment(
    studentFeeId: number,
    amount: number,
    studentId: string,
    shiftId: number,
    paymentMode: string,
    customerName?: string,
    targetClass?: string,
    cashierName?: string,
    discountAmount = 0,
    originalBillAmount?: number,
    clientTransactionId = crypto.randomUUID(),
  ) {
    const { data: sf, error: feeError } = await supabase
      .from("student_fees")
      .select(
        "student_id, amount_due, amount_paid, discount_amount, fee_type_id, fee_types(name)",
      )
      .eq("id", studentFeeId)
      .single();
    if (feeError) throw feeError;
    if (!sf) throw new Error("Fee record not found");
    if (sf.student_id !== studentId || !sf.fee_type_id)
      throw new Error("Payment must be allocated to this student's fee head");
    if (!Number.isFinite(amount) || amount <= 0)
      throw new Error("Payment amount must be greater than zero.");
    if (!Number.isFinite(discountAmount) || discountAmount < 0)
      throw new Error("Discount must be a valid non-negative amount.");
    if (
      originalBillAmount != null &&
      (!Number.isFinite(originalBillAmount) || originalBillAmount < 0)
    )
      throw new Error(
        "Original bill amount must be a valid non-negative amount.",
      );
    const balance = Number(sf.amount_due) - Number(sf.amount_paid);
    if (discountAmount > balance + 0.01)
      throw new Error("Discount cannot exceed the remaining fee balance.");
    if (amount > balance - discountAmount + 0.01)
      throw new Error(
        `Cannot pay ₦${amount.toLocaleString("en-NG")} — balance after discount is only ₦${(balance - discountAmount).toLocaleString("en-NG")}`,
      );

    const feeTypeName = (sf as any).fee_types?.name || "Fee Payment";
    await commitCashierCheckout({
      clientTransactionId,
      request: {
        kind: "FEE_PAYMENT",
        studentFeeId,
        studentId,
        shiftId,
        amount,
        discountAmount,
        paymentMode,
      },
      transaction: {
        student_id: studentId,
        shift_id: shiftId,
        type: "FEES_CASH_COLLECTION",
        amount_paid: amount,
        discount_amount: discountAmount,
        original_bill_amount:
          originalBillAmount ??
          Number(sf.amount_due) + Number(sf.discount_amount || 0),
        payment_mode: paymentMode,
        fee_type_id: sf.fee_type_id,
        customer_name: customerName || null,
        target_class: targetClass || null,
      },
      feeUpdate: {
        id: studentFeeId,
        expected_amount_due: Number(sf.amount_due),
        expected_amount_paid: Number(sf.amount_paid),
        amount_due: Number(sf.amount_due) - discountAmount,
        amount_paid: Number(sf.amount_paid) + amount,
        discount_amount: Number(sf.discount_amount || 0) + discountAmount,
      },
      ledgerEntries: [
        {
          student_id: studentId,
          entry_type: "credit",
          fee_type_name: feeTypeName,
          amount,
          payment_mode: paymentMode,
          cashier_name: cashierName || null,
        },
        ...(discountAmount > 0
          ? [
              {
                student_id: studentId,
                entry_type: "credit",
                fee_type_name: `${feeTypeName} Concession`,
                amount: discountAmount,
                payment_mode: paymentMode,
                cashier_name: cashierName || null,
              },
            ]
          : []),
      ],
    });

    return { success: true };
  },

  // ── Sync current_fees_owed with live sum of student_fees ─────────────────
  async syncStudentOwedBalance(studentId: string): Promise<number> {
    const [
      { data: allFees, error: feeError },
      { data: balanceEntries, error: balanceError },
    ] = await Promise.all([
      supabase
        .from("student_fees")
        .select("amount_due, amount_paid")
        .eq("student_id", studentId),
      supabase
        .from("ledger_entries")
        .select("fee_type_name, amount")
        .eq("student_id", studentId)
        .eq("entry_type", "debit")
        .or(
          "fee_type_name.ilike.%Remaining Balance%,fee_type_name.ilike.%Outstanding Balance Forward%",
        ),
    ]);
    if (feeError) throw feeError;
    if (balanceError) throw balanceError;
    const trueBalance =
      (allFees || []).reduce(
        (sum: number, sf: any) =>
          sum + Math.max(0, Number(sf.amount_due) - Number(sf.amount_paid)),
        0,
      ) +
      (balanceEntries || []).reduce(
        (sum: number, entry: any) =>
          String(entry.fee_type_name || "").startsWith("Class Fee — ")
            ? sum
            : sum + Number(entry.amount || 0),
        0,
      );
    const { error: updateError } = await supabase
      .from("students")
      .update({
        current_fees_owed: trueBalance,
        updated_at: new Date().toISOString(),
      })
      .eq("student_id", studentId);
    if (updateError) throw updateError;
    return trueBalance;
  },

  // ── Database Deep-Clean: Orphaned, Lingering, and Inactive Session Fees ──
  async deepCleanFeeAssignments(): Promise<{
    deletedCount: number;
    updatedStudents: number;
  }> {
    const [{ data: feeTypes }, { data: students }, { data: studentFees }] =
      await Promise.all([
        supabase.from("fee_types").select("*"),
        supabase.from("students").select("student_id, name, current_fees_owed"),
        supabase.from("student_fees").select("*, fee_types(*)"),
      ]);

    const validFtIds = new Set((feeTypes || []).map((f: any) => f.id));
    const idsToDelete: number[] = [];

    for (const sf of studentFees || []) {
      const isPaid = Number(sf.amount_paid) > 0;
      const ft = (sf as any).fee_types;

      // 1. Orphan fee_type_id
      if (!validFtIds.has(sf.fee_type_id) || !ft) {
        if (!isPaid) idsToDelete.push(sf.id);
        continue;
      }

      const ftName = (ft.name || "").toLowerCase();

      // 2. Lingering 'Money for Window' (unpaid)
      if (ftName.includes("money for window") && !isPaid) {
        idsToDelete.push(sf.id);
        continue;
      }

      // Unpaid historical fees are retained and displayed as Arrears B/F.
    }

    if (idsToDelete.length > 0) {
      await supabase.from("student_fees").delete().in("id", idsToDelete);
    }

    // Recalibrate balances
    let updatedStudents = 0;
    for (const stu of students || []) {
      await ledgerAPI.syncStudentFeeBalances(stu.student_id);
      const correct = await studentFeeAPI.syncStudentOwedBalance(
        stu.student_id,
      );
      if (Number(stu.current_fees_owed) !== correct) updatedStudents++;
    }

    return { deletedCount: idsToDelete.length, updatedStudents };
  },

  // ── Auto-assign matching Fee Types for a student ─────────────────────────
  // Evaluates matching fee types for student's class, housing status, session, and active term.
  // Never attaches duplicate charges if student already has that Fee Type logged for the active term/session.
  async autoAssignFeesForStudent(
    studentId: string,
  ): Promise<{ added: number; feeNames: string[] }> {
    const { data: student, error: stErr } = await supabase
      .from("students")
      .select("student_id, student_class, student_status, admission_type")
      .eq("student_id", studentId)
      .maybeSingle();
    if (stErr) throw stErr;
    if (!student) return { added: 0, feeNames: [] };

    const settings = await settingsAPI.get();
    const currentTerm = settings.current_term || "First Term";
    const currentSession = settings.academic_session || "2026/2027";

    const { data: feeTypes, error: ftErr } = await supabase
      .from("fee_types")
      .select("*");
    if (ftErr) throw ftErr;
    if (!feeTypes) return { added: 0, feeNames: [] };

    // Fetch existing fees with fee_type metadata
    const { data: existingSFs, error: existingError } = await supabase
      .from("student_fees")
      .select("id, fee_type_id, fee_types(id, name, term, academic_session)")
      .eq("student_id", studentId);
    if (existingError) throw existingError;

    const existingFeeTypeIds = new Set<number>();
    const existingTermFeeNames = new Set<string>();

    for (const sf of existingSFs || []) {
      existingFeeTypeIds.add(sf.fee_type_id);
      const ft = (sf as any).fee_types;
      if (ft) {
        const ftTerm = ft.term || currentTerm;
        const ftSession = ft.academic_session || currentSession;
        if (ftTerm === currentTerm && ftSession === currentSession) {
          existingTermFeeNames.add((ft.name || "").trim().toLowerCase());
        }
      }
    }

    const status = student.student_status || "Day";
    const studentClass = student.student_class;
    const admissionType = student.admission_type || "Returning";

    const matchingFeeTypes = feeTypes.filter((ft: any) => {
      // Archived filter
      if (ft.fee_category === "archived" || ft.class_filter === "__ARCHIVED__")
        return false;

      // Academic Session filter: strict match
      if (ft.academic_session && ft.academic_session !== currentSession)
        return false;
      // Term filter: must match current active term (or apply to all terms if null)
      if (ft.term && ft.term !== currentTerm) return false;

      // Class filter: strict match if specified
      if (ft.class_filter) {
        const classList = ft.class_filter
          .split(",")
          .map((c: string) => c.trim());
        if (!classList.includes(studentClass)) return false;
      }

      // Housing status filter: strict tier separation
      const appTo = ft.applicable_to || "All Students";
      const ftNameLower = (ft.name || "").toLowerCase();
      if (
        status === "Day" &&
        (appTo === "Boarding" || ftNameLower.includes("boarding"))
      )
        return false;
      if (
        status === "Boarding" &&
        (appTo === "Day" || ftNameLower.includes("day"))
      )
        return false;
      if (appTo === "Day" && status !== "Day") return false;
      if (appTo === "Boarding" && status !== "Boarding") return false;

      // Registration fee category check
      if (ft.fee_category === "registration" && admissionType !== "New")
        return false;

      // Prevent duplicate charges:
      // 1. Never attach if student already has this exact fee_type_id logged (WHERE fee_type_id NOT IN ...)
      if (existingFeeTypeIds.has(ft.id)) return false;
      // 2. Never attach if student already has a fee with this name logged for active term/session
      const cleanName = (ft.name || "").trim().toLowerCase();
      if (existingTermFeeNames.has(cleanName)) return false;

      // 3. Prevent duplicate tuition / School Fees for the active term
      const isSchoolFee =
        cleanName.includes("school fee") || cleanName.includes("tuition");
      const hasSchoolFeeAlready = Array.from(existingTermFeeNames).some(
        (n) => n.includes("school fee") || n.includes("tuition"),
      );
      if (isSchoolFee && hasSchoolFeeAlready) return false;

      return true;
    });

    // Deduplicate within matching fees list: ensure only ONE school fee is attached
    let schoolFeeAttached = false;
    const deduplicatedFees = matchingFeeTypes.filter((ft: any) => {
      const cName = (ft.name || "").trim().toLowerCase();
      const isTuition =
        cName.includes("school fee") || cName.includes("tuition");
      if (isTuition) {
        if (schoolFeeAttached) return false;
        schoolFeeAttached = true;
      }
      return true;
    });

    let added = 0;
    const addedNames: string[] = [];
    for (const ft of deduplicatedFees) {
      const { error: insErr } = await supabase.from("student_fees").insert({
        student_id: studentId,
        fee_type_id: ft.id,
        amount_due: Number(ft.amount),
        amount_paid: 0,
      });
      if (insErr) throw insErr;
      added++;
      addedNames.push(ft.name);
      existingFeeTypeIds.add(ft.id);
      existingTermFeeNames.add((ft.name || "").trim().toLowerCase());
    }

    await ledgerAPI.syncStudentFeeBalances(studentId);
    await studentFeeAPI.syncStudentOwedBalance(studentId);

    return { added, feeNames: addedNames };
  },

  // ── Mid-Term Swaps: Class & Status update fee sync ───────────────────────
  // Rules:
  // 1. Unassign/remove old class fee charge for current term.
  // 2. Attach new class fee charge automatically for current term.
  // 3. Keep past academic term debts locked as Arrears B/F (NEVER touch debts from prior terms/sessions).
  // 4. DO NOT edit or void completed payment transactions (transactions table remains immutable).
  // 5. If partial/full payment was made on old class fee, transfer paid credit to new class fee.
  async handleMidTermSwap(params: {
    studentId: string;
    prevClass?: string;
    newClass: string;
    prevStatus?: string;
    newStatus?: string;
  }): Promise<{
    unassignedFees: string[];
    attachedFees: string[];
    transferredCredit: number;
    newBalance: number;
  }> {
    const { studentId, prevClass, newClass, prevStatus, newStatus } = params;

    const settings = await settingsAPI.get();
    const currentTerm = settings.current_term || "First Term";
    const currentSession = settings.academic_session || "2025/2026";

    // 1. Load student's current fee rows with fee_type metadata
    const { data: currentFees, error: cfErr } = await supabase
      .from("student_fees")
      .select("id, fee_type_id, amount_due, amount_paid, fee_types(*)")
      .eq("student_id", studentId);

    if (cfErr) throw cfErr;

    const unassignedFees: string[] = [];
    const attachedFees: string[] = [];
    let transferredCredit = 0;

    // 2. Classify existing fees:
    // Identify fees that belong to OLD class or OLD status for the CURRENT term/session
    // Any fee from a PAST term or session, or labeled "Arrears", is LOCKED as Arrears B/F.
    const feesToSwap: any[] = [];

    for (const sf of currentFees || []) {
      const ft = (sf as any).fee_types;
      if (!ft) continue;

      const ftTerm = ft.term || currentTerm;
      const ftSession = ft.academic_session || currentSession;
      const ftName = (ft.name || "").toLowerCase();

      // PAST term debts / Arrears B/F are LOCKED — skip them
      const isPastTerm = ftTerm !== currentTerm || ftSession !== currentSession;
      const isArrears =
        ftName.includes("arrears") ||
        ftName.includes("carried over") ||
        ftName.includes("b/f");
      if (isPastTerm || isArrears) {
        // Locked as Arrears B/F — do not touch!
        continue;
      }

      // Check if this fee was specific to the old class
      let isOldClassFee = false;
      if (prevClass && prevClass !== newClass && ft.class_filter) {
        const classList = ft.class_filter
          .split(",")
          .map((c: string) => c.trim());
        if (classList.includes(prevClass) && !classList.includes(newClass)) {
          isOldClassFee = true;
        }
      }

      // Check if this fee was specific to the old housing status
      let isOldStatusFee = false;
      if (prevStatus && newStatus && prevStatus !== newStatus) {
        const appTo = ft.applicable_to || "All Students";
        if (appTo === prevStatus && appTo !== "All Students") {
          isOldStatusFee = true;
        }
      }

      if (isOldClassFee || isOldStatusFee) {
        feesToSwap.push(sf);
      }
    }

    // 3. Find matching fees for the NEW class and status
    const { data: allFeeTypes, error: feeTypesError } = await supabase
      .from("fee_types")
      .select("*");
    if (feeTypesError) throw feeTypesError;

    const status = newStatus || prevStatus || "Day";

    // 4. For each fee to swap:
    // - If amount_paid == 0: unassign/delete the old fee row
    // - If amount_paid > 0: find replacement fee, transfer credit, delete old fee row
    // Transactions table is NEVER touched.
    for (const oldSF of feesToSwap) {
      const oldFT = (oldSF as any).fee_types;
      const oldPaid = Number(oldSF.amount_paid || 0);
      const oldFeeName = oldFT?.name || "Old Fee";

      if (oldPaid <= 0) {
        // Unpaid: cleanly remove
        const { error: deleteError } = await supabase
          .from("student_fees")
          .delete()
          .eq("id", oldSF.id);
        if (deleteError) throw deleteError;
        unassignedFees.push(oldFeeName);
      } else {
        // Paid or partially paid:
        // Find matching replacement fee type for newClass / newStatus
        const matchingNewFT = (allFeeTypes || []).find((ft: any) => {
          if (ft.academic_session && ft.academic_session !== currentSession)
            return false;
          if (ft.term && ft.term !== currentTerm) return false;

          // Must apply to newClass
          if (ft.class_filter) {
            const list = ft.class_filter
              .split(",")
              .map((c: string) => c.trim());
            if (!list.includes(newClass)) return false;
          }
          // Must match status
          const appTo = ft.applicable_to || "All Students";
          if (appTo === "Day" && status !== "Day") return false;
          if (appTo === "Boarding" && status !== "Boarding") return false;

          return true;
        });

        if (!matchingNewFT) {
          throw new Error(
            `Could not find a matching fee for ${oldFeeName} in ${newClass} (${status}).`,
          );
        }

        // Check if student already has matchingNewFT
        const { data: existingNewSF, error: existingFeeError } = await supabase
          .from("student_fees")
          .select("*")
          .eq("student_id", studentId)
          .eq("fee_type_id", matchingNewFT.id)
          .maybeSingle();
        if (existingFeeError) throw existingFeeError;

        const creditToApply = oldPaid;
        transferredCredit += creditToApply;

        if (existingNewSF) {
          // Add transferred credit to existing row
          const { error: updateError } = await supabase
            .from("student_fees")
            .update({
              amount_paid:
                Number(existingNewSF.amount_paid || 0) + creditToApply,
            })
            .eq("id", existingNewSF.id);
          if (updateError) throw updateError;
        } else {
          // Attach new fee type with credit transferred
          const { error: insertError } = await supabase
            .from("student_fees")
            .insert({
              student_id: studentId,
              fee_type_id: matchingNewFT.id,
              amount_due: Number(matchingNewFT.amount),
              amount_paid: creditToApply,
            });
          if (insertError) throw insertError;
          attachedFees.push(matchingNewFT.name);
        }

        // Delete the old fee record now that credit is safely transferred
        const { error: deleteError } = await supabase
          .from("student_fees")
          .delete()
          .eq("id", oldSF.id);
        if (deleteError) throw deleteError;
        unassignedFees.push(
          `${oldFeeName} (₦${creditToApply.toLocaleString()} credit transferred)`,
        );
      }
    }

    // 5. Attach any remaining matching fees for the new class/status (duplicate safe)
    const autoAssignResult =
      await studentFeeAPI.autoAssignFeesForStudent(studentId);
    attachedFees.push(...autoAssignResult.feeNames);

    // 6. Recalculate true balance and update student
    const newBalance = await studentFeeAPI.syncStudentOwedBalance(studentId);

    return {
      unassignedFees,
      attachedFees: [...new Set(attachedFees)],
      transferredCredit,
      newBalance,
    };
  },

  // ── Backward-compatible wrapper for status changes ────────────────────────
  async syncFeesForStatusChange(
    studentId: string,
    newStatus: "Day" | "Boarding",
    studentClass: string,
  ): Promise<{ removed: number; added: number }> {
    const swap = await studentFeeAPI.handleMidTermSwap({
      studentId,
      newClass: studentClass,
      newStatus,
      prevStatus: newStatus === "Day" ? "Boarding" : "Day",
    });
    return {
      removed: swap.unassignedFees.length,
      added: swap.attachedFees.length,
    };
  },
};

// ─── TRANSACTION INSERT HELPER ────────────────────────────────────────────────
type CashierCheckoutCommit = {
  clientTransactionId: string;
  request: Record<string, unknown>;
  transaction: Record<string, unknown>;
  items?: Record<string, unknown>[];
  issuances?: Record<string, unknown>[];
  stockChanges?: Record<string, unknown>[];
  ledgerEntries?: Record<string, unknown>[];
  feeUpdate?: Record<string, unknown> | null;
  applicantPayment?: Record<string, unknown> | null;
  ledgerUpdates?: Record<string, unknown>[];
  markApplicantEligible?: number | null;
  performedBy?: string;
};

async function commitCashierCheckout(checkout: CashierCheckoutCommit): Promise<{
  transactionId: number;
  duplicate: boolean;
  transaction: Record<string, unknown>;
}> {
  const { data, error } = await supabase.rpc("commit_cashier_checkout", {
    p_client_transaction_id: checkout.clientTransactionId,
    p_request: checkout.request,
    p_transaction:
      checkout.request.kind === "FEE_PAYMENT" ||
      checkout.request.kind === "BUNDLE_BALANCE_PAYMENT"
        ? { ...checkout.transaction, type: "FEES_CASH_COLLECTION" }
        : checkout.transaction,
    p_items: checkout.items || [],
    p_issuances: checkout.issuances || [],
    p_stock_changes: checkout.stockChanges || [],
    p_ledger_entries: checkout.ledgerEntries || [],
    p_fee_update: checkout.feeUpdate || null,
    p_applicant_payment: checkout.applicantPayment || null,
    p_ledger_updates: checkout.ledgerUpdates || [],
    p_mark_applicant_eligible: checkout.markApplicantEligible || null,
    p_performed_by: checkout.performedBy || "Cashier",
  });
  if (error) throw error;
  const result = data as {
    transaction_id?: number;
    duplicate?: boolean;
    transaction?: Record<string, unknown>;
  } | null;
  if (!result?.transaction_id)
    throw new Error(
      "Checkout was committed without returning a transaction ID.",
    );
  return {
    transactionId: result.transaction_id,
    duplicate: Boolean(result.duplicate),
    transaction: result.transaction || {},
  };
}

// Tries to stamp customer_name + target_class + academic_term into the row; if the columns don't
// exist yet in the live DB it retries without them (graceful fallback).
async function tryInsertTxn(
  payload: Record<string, any>,
): Promise<{ transaction_id: number }> {
  const { customer_name, target_class, balance_due, academic_term, ...base } =
    payload;
  const withSnap = {
    ...base,
    customer_name: customer_name ?? null,
    target_class: target_class ?? null,
    balance_due: balance_due ?? 0,
    academic_term: academic_term ?? null,
  };
  let { data, error } = await supabase
    .from("transactions")
    .insert(withSnap)
    .select("transaction_id")
    .single();
  if (
    error &&
    (error.message.includes("column") ||
      error.message.includes("does not exist"))
  ) {
    ({ data, error } = await supabase
      .from("transactions")
      .insert(base)
      .select("transaction_id")
      .single());
  }
  if (error) throw error;
  return data as { transaction_id: number };
}

// ─── TRANSACTIONS ─────────────────────────────────────────────────────────────
export const transactionAPI = {
  async getApplicantPayments(applicantId: number) {
    const { data, error } = await supabase
      .from("transactions")
      .select("type, amount_paid")
      .eq("applicant_id", applicantId)
      .neq("status", "VOIDED");
    if (error) throw error;
    return data || [];
  },
  async getApplicantsWithRegistrationPayments(applicantIds: number[]) {
    if (applicantIds.length === 0) return new Set<number>();
    const { data, error } = await supabase
      .from("transactions")
      .select(
        "applicant_id, type, amount_paid, status, notes, bundles(bundle_type)",
      )
      .in("applicant_id", applicantIds)
      .in("type", ["BUNDLE_PURCHASE", "REGISTRATION_PAYMENT"])
      .gt("amount_paid", 0);
    if (error) throw error;
    return new Set<number>(
      (data || [])
        .filter((transaction: any) => {
          if (transaction.status === "VOIDED") return false;
          const bundleType = transaction.bundles?.bundle_type;
          const notes = String(transaction.notes || "").toLowerCase();
          return (
            transaction.type === "REGISTRATION_PAYMENT" ||
            bundleType === "registration" ||
            notes.includes("registration fee") ||
            notes.includes("registration package")
          );
        })
        .map((transaction: any) => Number(transaction.applicant_id))
        .filter((id) => Number.isFinite(id)),
    );
  },
  async getHistory(filters?: { shiftId?: number; studentId?: string }) {
    let query = supabase.from("transactions").select(`
      *,
      students (
        name,
        student_class
      ),
      applicants (
        first_name,
        last_name,
        proposed_class
      )
    `);
    if (filters?.shiftId) query = query.eq("shift_id", filters.shiftId);
    if (filters?.studentId) query = query.eq("student_id", filters.studentId);
    query = query.order("timestamp", { ascending: false }).limit(500);

    const { data, error } = await query;
    if (error) throw error;

    return (data || []).map((t: any) => {
      let finalName = "";
      let finalClass = "";
      if (t.students) {
        finalName = t.students.name;
        finalClass = t.students.student_class || "—";
      } else if (t.applicants) {
        const app = t.applicants;
        finalName = `${app.first_name || ""} ${app.last_name || ""}`.trim();
        finalClass = app.proposed_class || "New Admission";
      } else {
        finalName = t.customer_name || "Walk-In";
        finalClass = t.target_class || "—";
      }
      return {
        transaction_id: t.transaction_id || t.id,
        student_id: t.student_id || "—",
        shift_id: t.shift_id,
        type: t.type,
        amount_paid: t.amount_paid,
        discount_amount: Number(t.discount_amount || 0),
        payment_mode: t.payment_mode,
        timestamp: t.timestamp,
        student_name: finalName,
        student_class: finalClass,
        balance_due: t.balance_due || 0,
        status: (t.status as string) || "ACTIVE",
        customer_name: finalName,
        target_class: finalClass,
      };
    });
  },
  async search(filters: {
    query?: string;
    startDate?: string;
    endDate?: string;
    type?: string;
    status?: string;
    paymentMode?: string;
  }) {
    // 1. Explicitly join with both students AND applicants directly from the transactions foreign keys
    let queryBuilder = supabase.from("transactions").select(`
        *,
        students (
          name,
          student_class
        ),
        applicants (
          first_name,
          last_name,
          proposed_class
        ),
        fee_types (name)
      `);

    // 2. Apply core parameters filtering without excluding voided rows by default.
    if (filters.paymentMode)
      queryBuilder = queryBuilder.eq("payment_mode", filters.paymentMode);
    if (filters.startDate)
      queryBuilder = queryBuilder.gte(
        "timestamp",
        `${filters.startDate}T00:00:00`,
      );
    if (filters.endDate)
      queryBuilder = queryBuilder.lte(
        "timestamp",
        `${filters.endDate}T23:59:59`,
      );
    if (filters.status) {
      const normalizedStatus = filters.status.trim().toLowerCase();
      if (normalizedStatus === "voided") {
        queryBuilder = queryBuilder.eq("status", "VOIDED");
      } else if (normalizedStatus === "completed") {
        queryBuilder = queryBuilder.neq("status", "VOIDED");
      }
    }

    queryBuilder = queryBuilder
      .order("timestamp", { ascending: false })
      .limit(500);

    const { data, error } = await queryBuilder;
    if (error) throw error;

    // 3. Flatten matching profile tables down cleanly for the UI layout
    let results = (data || []).map((t: any) => {
      let finalName = "";
      let finalClass = "";

      if (t.students) {
        // Enrolled fully active student match
        finalName = t.students.name;
        finalClass = t.students.student_class || "—";
      } else if (t.applicants) {
        // Pending admission / registration stage applicant match
        const app = t.applicants;
        finalName = `${app.first_name || ""} ${app.last_name || ""}`.trim();
        finalClass = app.proposed_class || "New Admission";
      } else {
        // Fallback for standalone baseline cash system sales
        finalName = "Walk-In Applicant";
        finalClass = "—";
      }
      return {
        transaction_id: t.transaction_id || t.id,
        // Remove the APP-# placeholder fallback and leave it clean
        student_id: t.student_id || "—",
        shift_id: t.shift_id,
        type: t.type,
        amount_paid: t.amount_paid,
        discount_amount: Number(t.discount_amount || 0),
        payment_mode: t.payment_mode,
        timestamp: t.timestamp,
        fee_type_name: t.fee_types?.name || t.fee_type || "",
        description: t.description || t.notes || "",
        student_name: finalName,
        student_class: finalClass,
        status: (t.status as string) || "ACTIVE",
      };
    });

    const normalizeTransactionType = (value?: string) =>
      String(value ?? "")
        .trim()
        .toLowerCase()
        .replace(/[_\s-]+/g, " ");

    if (filters.type) {
      const normalizedFilter = normalizeTransactionType(filters.type);
      results = results.filter((t: any) => {
        const normalizedType = normalizeTransactionType(t.type);
        return normalizedType === normalizedFilter;
      });
    }

    // 4. Handle structural text matching filtration (client-side)
    if (filters.query) {
      const qLow = filters.query.toLowerCase();
      results = results.filter(
        (t: any) =>
          t.student_name?.toLowerCase().includes(qLow) ||
          t.student_id?.toLowerCase().includes(qLow),
      );
    }

    return results;
  },
  async getDetails(transactionId: number) {
    const { data: items, error: itemsError } = await supabase
      .from("transaction_items")
      .select("*, inventory(item_name, selling_price)")
      .eq("transaction_id", transactionId);
    if (itemsError) throw itemsError;

    const { data: txn, error: txnError } = await supabase
      .from("transactions")
      .select(
        `
        *,
        fee_types(name),
        students(name, student_class),
        applicants(first_name, last_name, proposed_class)
      `,
      )
      .eq("transaction_id", transactionId)
      .maybeSingle();
    if (txnError) throw txnError;

    let receiptItems = (items || []).map((i: any) => ({
      ...i,
      item_name: i.item_name || i.inventory?.item_name,
      unit_price: Number(i.unit_price ?? i.inventory?.selling_price ?? 0),
      total_price: Number(
        i.total_price ??
          Number(i.quantity || 1) *
            Number(i.unit_price ?? i.inventory?.selling_price ?? 0),
      ),
    }));

    if (
      receiptItems.length === 0 &&
      ["BUNDLE_PURCHASE", "Bundle", "ACCEPTANCE_FEE"].includes(txn?.type) &&
      txn.bundle_id
    ) {
      const { data: bundleItems, error: bundleItemsError } = await supabase
        .from("bundle_items")
        .select("quantity, inventory(item_name, selling_price)")
        .eq("bundle_id", txn.bundle_id);
      if (bundleItemsError) throw bundleItemsError;
      receiptItems = (bundleItems || []).map((item: any) => ({
        item_name: item.inventory?.item_name || "Bundle Item",
        quantity: Number(item.quantity || 1),
        unit_price: 0,
        total_price: 0,
      }));
    }

    if (receiptItems.length === 0 && txn) {
      const isTuitionPayment = ["FEES_CASH_COLLECTION", "FEE_PAYMENT"].includes(
        txn.type,
      );
      receiptItems = [
        {
          item_name:
            txn.fee_types?.name || txn.description || txn.type || "Payment",
          quantity: 1,
          unit_price: Number(txn.amount_paid ?? txn.amount ?? 0),
          total_price: Number(txn.amount_paid ?? txn.amount ?? 0),
          is_fee_payment: isTuitionPayment,
        },
      ];
    }

    // Derive customer_name and target_class from relations if not already captured
    let customerName = txn?.customer_name;
    let targetClass = txn?.target_class;
    if (!customerName && txn?.students) {
      customerName = txn.students.name;
    }
    if (!customerName && txn?.applicants) {
      customerName =
        `${txn.applicants.first_name || ""} ${txn.applicants.last_name || ""}`.trim();
    }
    if (!targetClass && txn?.students) {
      targetClass = txn.students.student_class;
    }
    if (!targetClass && txn?.applicants) {
      targetClass = txn.applicants.proposed_class;
    }

    return {
      items: receiptItems,
      transaction: txn
        ? {
            ...txn,
            fee_type_name: txn.fee_types?.name || null,
            customer_name: customerName,
            target_class: targetClass,
          }
        : null,
    };
  },

  async update(
    transactionId: number,
    updates: { type?: string; payment_mode?: string },
  ) {
    const { data: current, error: currentError } = await supabase
      .from("transactions")
      .select(
        "transaction_id, student_id, fee_type_id, bundle_id, type, payment_mode, amount_paid, notes, status",
      )
      .eq("transaction_id", transactionId)
      .maybeSingle();
    if (currentError) throw currentError;
    if (!current) throw new Error("Transaction not found");
    if (String(current.status || "").toUpperCase() === "VOIDED")
      throw new Error("Voided transactions cannot be edited");

    const nextType = updates.type || current.type;
    if (
      nextType === "FEES_CASH_COLLECTION" &&
      current.student_id &&
      !current.fee_type_id &&
      !current.bundle_id
    )
      throw new Error(
        "A fee payment must be linked to a fee head or registration bundle.",
      );

    let feeBalanceAdjustment: { id: number; amount_paid: number } | null = null;
    if (
      current.student_id &&
      current.bundle_id == null &&
      current.fee_type_id &&
      current.type !== nextType
    ) {
      if (
        current.type === "FEES_CASH_COLLECTION" ||
        nextType === "FEES_CASH_COLLECTION"
      ) {
        const { data: fee, error: feeError } = await supabase
          .from("student_fees")
          .select("id, amount_due, amount_paid")
          .eq("student_id", current.student_id)
          .eq("fee_type_id", current.fee_type_id)
          .maybeSingle();
        if (feeError) throw feeError;
        if (!fee)
          throw new Error(
            "The linked fee head is not assigned to this student.",
          );
        const adjustment =
          current.type === "FEES_CASH_COLLECTION"
            ? Number(fee.amount_paid || 0) - Number(current.amount_paid || 0)
            : Number(fee.amount_paid || 0) + Number(current.amount_paid || 0);
        if (
          nextType === "FEES_CASH_COLLECTION" &&
          adjustment > Number(fee.amount_due || 0) + 0.01
        )
          throw new Error("This edit would overpay the linked fee head.");
        feeBalanceAdjustment = {
          id: fee.id,
          amount_paid: Math.max(0, adjustment),
        };
      }
    }

    const rawPaymentMode = updates.payment_mode?.trim().toLowerCase();
    const normalizedPaymentMode = rawPaymentMode?.replace(/[\s-]+/g, "_");
    const paymentMode =
      rawPaymentMode === "pos / transfer"
        ? "pos_transfer"
        : normalizedPaymentMode === "cash"
          ? "cash"
          : normalizedPaymentMode;
    const normalizedUpdates = {
      ...updates,
      ...(paymentMode ? { payment_mode: paymentMode } : {}),
    };
    const auditDetail = [
      current.type !== nextType ? `type ${current.type} → ${nextType}` : null,
      updates.payment_mode && updates.payment_mode !== current.payment_mode
        ? `payment mode ${current.payment_mode || "unset"} → ${updates.payment_mode}`
        : null,
    ]
      .filter(Boolean)
      .join("; ");
    const auditNote = `[Audit ${new Date().toISOString()}] Updated ${auditDetail}`;
    const { data, error } = await supabase
      .from("transactions")
      .update({
        ...normalizedUpdates,
        notes: [current.notes, auditNote].filter(Boolean).join(" | "),
      })
      .eq("transaction_id", transactionId)
      .select("transaction_id, type, payment_mode, status");
    if (error) throw error;
    const transaction: any = data?.[0] || data;

    if (feeBalanceAdjustment) {
      const { error: feeAdjustmentError } = await supabase
        .from("student_fees")
        .update({ amount_paid: feeBalanceAdjustment.amount_paid })
        .eq("id", feeBalanceAdjustment.id);
      if (feeAdjustmentError) throw feeAdjustmentError;
    }
    if (normalizedUpdates.payment_mode) {
      const { error: ledgerUpdateError } = await supabase
        .from("ledger_entries")
        .update({ payment_mode: normalizedUpdates.payment_mode })
        .eq("transaction_id", transactionId)
        .eq("entry_type", "credit");
      if (ledgerUpdateError) throw ledgerUpdateError;
    }
    if (current.student_id) {
      await ledgerAPI.syncStudentFeeBalances(current.student_id);
      await studentFeeAPI.syncStudentOwedBalance(current.student_id);
    }
    window.dispatchEvent(
      new CustomEvent("pos:transaction-updated", {
        detail: { transactionId },
      }),
    );
    return { success: true, transaction };
  },

  async void(transactionId: number) {
    // 1. Fetch the transaction to understand what to reverse
    const { data: txnRows, error: fetchErr } = await supabase
      .from("transactions")
      .select("*")
      .eq("transaction_id", transactionId)
      .limit(1);
    const txn = txnRows?.[0];
    if (fetchErr) throw fetchErr;
    if (!txn) throw new Error("Transaction not found");
    if (
      String(txn.status || "").toUpperCase() === "VOIDED" ||
      txn.is_voided === true
    ) {
      throw new Error("Transaction is already voided");
    }
    if (txn.type === "BUNDLE_PURCHASE") {
      const { data: installments, error: installmentsError } = await supabase
        .from("transactions")
        .select("amount_paid, status")
        .eq("student_id", txn.student_id)
        .ilike("notes", `%Ref: Txn #${transactionId}; Append-only%`);
      if (installmentsError) throw installmentsError;
      if (
        (installments || []).some(
          (installment: any) =>
            String(installment.status || "").toUpperCase() !== "VOIDED",
        )
      )
        throw new Error(
          "Void the active installment payments before voiding this registration charge.",
        );
    }

    // 2. Mark as VOIDED — audit row stays forever, never deleted
    const voidedAt = new Date().toISOString();
    let { data: voidedData, error: voidErr } = await supabase
      .from("transactions")
      .update({ status: "VOIDED", voided_at: voidedAt })
      .eq("transaction_id", transactionId)
      .select("transaction_id, status");
    if (
      voidErr &&
      String(voidErr.message || "")
        .toLowerCase()
        .includes("voided_at")
    ) {
      ({ data: voidedData, error: voidErr } = await supabase
        .from("transactions")
        .update({ status: "VOIDED" })
        .eq("transaction_id", transactionId)
        .select("transaction_id, status"));
    }
    if (voidErr) throw voidErr;
    const updatedTransaction: any = voidedData?.[0] || voidedData;
    if (
      String((updatedTransaction as any)?.status || "")
        .trim()
        .toUpperCase() !== "VOIDED"
    ) {
      throw new Error("Transaction status was not persisted as VOIDED");
    }

    const amount = Number(txn.amount_paid);

    // 3. Reverse the student fee ledger for fee-head payments.
    if (
      txn.type === "FEES_CASH_COLLECTION" &&
      txn.student_id &&
      txn.fee_type_id &&
      !txn.bundle_id
    ) {
      const { data: fee, error: feeError } = await supabase
        .from("student_fees")
        .select("id, amount_paid")
        .eq("student_id", txn.student_id)
        .eq("fee_type_id", txn.fee_type_id)
        .maybeSingle();
      if (feeError) throw feeError;
      if (!fee)
        throw new Error("The fee record for this payment could not be found.");
      const { error: feeUpdateError } = await supabase
        .from("student_fees")
        .update({
          amount_paid: Math.max(0, Number(fee.amount_paid || 0) - amount),
        })
        .eq("id", fee.id);
      if (feeUpdateError) throw feeUpdateError;
    }

    // 4. Reverse the applicant_payments ledger for bundle/acceptance fees
    if (
      (txn.type === "ACCEPTANCE_FEE" || txn.type === "BUNDLE_PURCHASE") &&
      txn.applicant_id &&
      txn.bundle_id
    ) {
      const { data: payment, error: paymentError } = await supabase
        .from("applicant_payments")
        .select("id, amount_paid")
        .eq("applicant_id", txn.applicant_id)
        .eq("bundle_id", txn.bundle_id)
        .maybeSingle();
      if (paymentError) throw paymentError;
      if (payment) {
        const { error } = await supabase
          .from("applicant_payments")
          .update({
            amount_paid: Math.max(0, Number(payment.amount_paid) - amount),
          })
          .eq("id", payment.id);
        if (error) throw error;
      }
    }

    // 5. Reverse ledger entries (double-entry accounting)
    await ledgerAPI.reverseForTransaction(transactionId);
    const installmentParentId = String(txn.notes || "").match(
      /Bundle Installment Payment \(Ref: Txn #(\d+); Append-only\)/,
    )?.[1];
    if (installmentParentId) {
      const parentId = Number(installmentParentId);
      const { data: parent, error: parentError } = await supabase
        .from("transactions")
        .select("student_id, balance_due")
        .eq("transaction_id", parentId)
        .maybeSingle();
      if (parentError) throw parentError;
      if (parent) {
        const { data: activeInstallments, error: installmentError } =
          await supabase
            .from("transactions")
            .select("amount_paid, status")
            .eq("student_id", parent.student_id)
            .ilike("notes", `%Ref: Txn #${parentId}; Append-only%`);
        if (installmentError) throw installmentError;
        const paid = (activeInstallments || []).reduce(
          (sum: number, installment: any) =>
            String(installment.status || "").toUpperCase() === "VOIDED"
              ? sum
              : sum + Number(installment.amount_paid || 0),
          0,
        );
        const balance = Math.max(0, Number(parent.balance_due || 0) - paid);
        const { data: balanceEntry, error: balanceEntryError } = await supabase
          .from("ledger_entries")
          .select("id, fee_type_name")
          .eq("transaction_id", parentId)
          .eq("entry_type", "debit")
          .maybeSingle();
        if (balanceEntryError) throw balanceEntryError;
        const feeName =
          balanceEntry?.fee_type_name ||
          "Registration Package Remaining Balance";
        if (balance > 0 && balanceEntry) {
          const { error } = await supabase
            .from("ledger_entries")
            .update({ amount: balance, fee_type_name: feeName })
            .eq("id", balanceEntry.id);
          if (error) throw error;
        } else if (balance > 0) {
          const { error } = await supabase.from("ledger_entries").insert({
            student_id: parent.student_id,
            transaction_id: parentId,
            entry_type: "debit",
            fee_type_name: feeName,
            amount: balance,
            academic_term: txn.academic_term || null,
          });
          if (error) throw error;
        }
      }
    }

    // 6. Cascade: clean up student_book_issuances tied to this transaction
    try {
      const { data: issuances } = await supabase
        .from("student_book_issuances")
        .select("id, item_id, quantity, status, stock_deducted")
        .eq("transaction_id", transactionId);

      if (issuances && issuances.length > 0) {
        // Restore stock for items that were already delivered/deducted
        for (const iss of issuances as any[]) {
          if (
            iss.stock_deducted &&
            iss.item_id &&
            txn.type !== "STORE_PURCHASE" &&
            txn.type !== "FORM_FEE"
          ) {
            await inventoryAPI.changeStock(
              iss.item_id,
              Number(iss.quantity || 1),
              "RETURN",
              `Voided transaction #${transactionId}`,
            );
          }
        }
        // Keep issuance rows for audit and prevent any later fulfillment.
        await supabase
          .from("student_book_issuances")
          .update({ status: "voided" })
          .eq("transaction_id", transactionId);
      }
    } catch (e) {
      // Issuance cleanup failure is non-fatal — void still succeeds
    }

    // Direct store purchases do not create issuance rows, so restore their
    // itemized stock here. Bundle stock is restored above from issuances.
    if (txn.type === "STORE_PURCHASE" || txn.type === "FORM_FEE") {
      try {
        const { data: itemRows } = await supabase
          .from("transaction_items")
          .select("item_id, quantity")
          .eq("transaction_id", transactionId);
        for (const item of itemRows || []) {
          if (!item.item_id) continue;
          if (Number(item.quantity || 0) > 0)
            await inventoryAPI.changeStock(
              item.item_id,
              Number(item.quantity),
              "RETURN",
              `Voided transaction #${transactionId}`,
            );
        }
      } catch (e) {
        console.error("Failed to restore store stock after void:", e);
      }
    }

    // 7. Cascade: revert applicant status for bundle/acceptance fee transactions
    if (
      (txn.type === "ACCEPTANCE_FEE" || txn.type === "BUNDLE_PURCHASE") &&
      txn.applicant_id
    ) {
      try {
        await supabase
          .from("applicants")
          .update({
            status: "pending",
            eligible_at: null,
            updated_at: new Date().toISOString(),
          })
          .eq("id", txn.applicant_id)
          .in("status", ["eligible", "enrolled"]);
      } catch (e) {
        // Applicant may have been deleted — void still succeeds
      }
    }

    // 8. Active Shift vs. Historical Shift Reversal Logic:
    // - Active Shift: If a transaction is voided within its currently OPEN shift, immediately deduct
    //   the amount from that active shift's running cash total.
    // - Closed/Historical Shifts: If voided AFTER its shift has closed, DO NOT alter past Shift History records.
    //   Record an Admin Reversal audit log, deduct the amount from current global revenue, and credit the student's ledger balance.
    if (txn.shift_id) {
      try {
        const { data: shiftRows } = await supabase
          .from("shifts")
          .select("*")
          .eq("id", txn.shift_id)
          .limit(1);
        const shift = shiftRows?.[0];

        if (shift) {
          if (shift.status === "open") {
            // Recalculate active shift expected cash immediately
            const { data: cashTxns } = await supabase
              .from("transactions")
              .select("amount_paid")
              .eq("shift_id", txn.shift_id)
              .eq("payment_mode", "Cash")
              .neq("status", "VOIDED");

            const totalCashSales = (cashTxns || []).reduce(
              (s: number, t: any) => s + Number(t.amount_paid),
              0,
            );

            const { data: cashExpenses } = await supabase
              .from("expenses")
              .select("amount")
              .eq("shift_id", txn.shift_id)
              .eq("payment_mode", "Cash Drawer");

            const totalCashExpenses = (cashExpenses || []).reduce(
              (s: number, e: any) => s + Number(e.amount),
              0,
            );

            const expectedCash =
              Number(shift.opening_cash || 0) +
              totalCashSales -
              totalCashExpenses;
            await supabase
              .from("shifts")
              .update({ expected_closing_cash: expectedCash })
              .eq("id", txn.shift_id);
          } else {
            // Closed/Historical Shift: DO NOT alter past shift records (closing_cash, cash_difference, expected_closing_cash preserved).
            // Record an Admin Reversal audit note on the voided transaction for tracking.
            const reversalNote = `[Admin Reversal - Historical Shift #${txn.shift_id} (Closed)] Voided on ${new Date().toLocaleString()}. Past shift record preserved.`;
            const currentNotes = txn.notes
              ? `${txn.notes} | ${reversalNote}`
              : reversalNote;
            await supabase
              .from("transactions")
              .update({ notes: currentNotes })
              .eq("transaction_id", transactionId);
          }
        }
      } catch (e) {
        console.error("Failed to synchronize shift cash after void:", e);
      }
    }

    if (txn.student_id) {
      await ledgerAPI.syncStudentFeeBalances(txn.student_id);
      await studentFeeAPI.syncStudentOwedBalance(txn.student_id);
    }
    window.dispatchEvent(
      new CustomEvent("pos:transaction-voided", {
        detail: { transactionId },
      }),
    );
    return { success: true, transaction: updatedTransaction };
  },

  async createPurchase(
    studentId: string,
    shiftId: number,
    cart: {
      item_id: number;
      item_name: string;
      selling_price: number;
      quantity: number;
    }[],
    paymentMode: string,
    customerName?: string,
    targetClass?: string,
    clientTransactionId = crypto.randomUUID(),
    cashierName?: string,
  ) {
    const total = cart.reduce((s, i) => s + i.selling_price * i.quantity, 0);

    // Re-check live stock — only in-stock items go on the receipt and into
    // transaction_items. Out-of-stock items are tracked in student_book_issuances.
    const liveStock = await inventoryAPI.getStockLevels(
      cart.map((i) => i.item_id),
    );
    const inStockCart = cart.filter((i) => (liveStock[i.item_id] ?? 0) > 0);
    // Insert ONLY in-stock items into transaction_items
    const itemRows = inStockCart.map((i) => ({
      item_id: i.item_id,
      item_name: i.item_name,
      quantity: i.quantity,
      unit_price: i.selling_price,
      total_price: i.selling_price * i.quantity,
    }));
    // The atomic checkout RPC writes line items and inventory movements.

    // Track ALL items in student_book_issuances for fulfillment tracking.
    // In-stock items are marked stock_deducted=true and status=assigned.
    // Out-of-stock items are stock_deducted=false and status=unassigned.
    const issuanceRows = cart.map((item) => {
      const wasInStock = (liveStock[item.item_id] ?? 0) > 0;
      return {
        student_id: studentId,
        item_id: item.item_id,
        book_name: item.item_name,
        item_name: item.item_name,
        bundle_name: "Store Purchase",
        quantity: item.quantity,
        status: wasInStock ? "assigned" : "unassigned",
        stock_deducted: wasInStock,
      };
    });

    const { transactionId: txnId } = await commitCashierCheckout({
      clientTransactionId,
      request: {
        kind: "STORE_PURCHASE",
        studentId,
        shiftId,
        cart,
        paymentMode,
      },
      transaction: {
        student_id: studentId,
        shift_id: shiftId,
        type: "STORE_PURCHASE",
        amount_paid: total,
        payment_mode: paymentMode,
        customer_name: customerName || null,
        target_class: targetClass || null,
      },
      items: itemRows,
      issuances: issuanceRows,
      stockChanges: inStockCart.map(({ item_id, quantity }) => ({
        item_id,
        quantity,
      })),
      ledgerEntries: [
        {
          student_id: studentId,
          entry_type: "debit",
          fee_type_name: "Store Purchase",
          amount: total,
        },
        {
          student_id: studentId,
          entry_type: "credit",
          fee_type_name: "Store Purchase",
          amount: total,
          payment_mode: paymentMode,
          cashier_name: cashierName || null,
        },
      ],
      performedBy: cashierName,
    });

    return {
      success: true,
      transaction_id: txnId,
      items: inStockCart.map((i) => ({
        item_name: i.item_name,
        quantity: i.quantity,
      })),
    };
  },

  async createRegistration(
    studentId: string,
    shiftId: number,
    registrationFeeId: number | null,
    feeAmount: number,
    selectedItems: {
      item_id: number;
      item_name: string;
      selling_price: number;
      quantity: number;
    }[],
    paymentMode: string,
    customerName?: string,
    targetClass?: string,
    clientTransactionId = crypto.randomUUID(),
    cashierName?: string,
  ) {
    if (!Number.isFinite(feeAmount) || feeAmount < 0)
      throw new Error("Registration fee must be a valid non-negative amount.");

    let feeUpdate: Record<string, unknown> | null = null;
    let feeTypeName = "Registration Package";
    let feeTypeId: number | null = null;
    if (registrationFeeId !== null && feeAmount > 0) {
      const { data: studentFee, error: feeError } = await supabase
        .from("student_fees")
        .select(
          "id, student_id, amount_due, amount_paid, discount_amount, fee_type_id, fee_types(name)",
        )
        .eq("student_id", studentId)
        .eq("fee_type_id", registrationFeeId)
        .maybeSingle();
      if (feeError) throw feeError;
      if (!studentFee)
        throw new Error(
          "The selected registration fee is not assigned to this student.",
        );
      const remaining =
        Number(studentFee.amount_due) - Number(studentFee.amount_paid);
      if (feeAmount > remaining + 0.01)
        throw new Error(
          "Registration payment exceeds the outstanding fee balance.",
        );
      feeTypeId = studentFee.fee_type_id;
      feeTypeName = (studentFee as any).fee_types?.name || feeTypeName;
      feeUpdate = {
        id: studentFee.id,
        expected_amount_due: Number(studentFee.amount_due),
        expected_amount_paid: Number(studentFee.amount_paid),
        amount_due: Number(studentFee.amount_due),
        amount_paid: Number(studentFee.amount_paid) + feeAmount,
        discount_amount: Number(studentFee.discount_amount || 0),
      };
    }

    const itemTotal = selectedItems.reduce(
      (sum, item) => sum + Number(item.selling_price) * Number(item.quantity),
      0,
    );
    const total = feeAmount + itemTotal;
    if (total <= 0)
      throw new Error("Registration checkout total must be greater than zero.");
    const itemRows = selectedItems.map((item) => ({
      item_id: item.item_id,
      item_name: item.item_name,
      quantity: item.quantity,
      unit_price: Number(item.selling_price),
      total_price: Number(item.selling_price) * Number(item.quantity),
    }));
    const issuanceRows = selectedItems.map((item) => ({
      student_id: studentId,
      item_id: item.item_id,
      book_name: item.item_name,
      item_name: item.item_name,
      bundle_name: "Registration Package",
      quantity: item.quantity,
      status: "assigned",
      stock_deducted: true,
    }));
    const { transactionId } = await commitCashierCheckout({
      clientTransactionId,
      request: {
        kind: "STUDENT_REGISTRATION",
        studentId,
        shiftId,
        registrationFeeId,
        feeAmount,
        selectedItems,
        paymentMode,
      },
      transaction: {
        student_id: studentId,
        shift_id: shiftId,
        type: "BUNDLE_PURCHASE",
        amount_paid: total,
        payment_mode: paymentMode,
        fee_type_id: feeTypeId,
        customer_name: customerName || null,
        target_class: targetClass || null,
        notes: `Registration Package — ${feeTypeName}`,
        balance_due: 0,
        academic_term: (await settingsAPI.get()).current_term || "First Term",
      },
      items: itemRows,
      issuances: issuanceRows,
      stockChanges: selectedItems.map((item) => ({
        item_id: item.item_id,
        quantity: item.quantity,
      })),
      feeUpdate,
      ledgerEntries: [
        {
          student_id: studentId,
          entry_type: "debit",
          fee_type_name: feeTypeName,
          amount: total,
        },
        {
          student_id: studentId,
          entry_type: "credit",
          fee_type_name: feeTypeName,
          amount: total,
          payment_mode: paymentMode,
          cashier_name: cashierName || null,
        },
      ],
      performedBy: cashierName,
    });
    return { success: true, transactionId, total };
  },

  async getForStudent(studentId: string) {
    const { data: txns, error } = await supabase
      .from("transactions")
      .select("*, fee_types(name)")
      .eq("student_id", studentId)
      .order("timestamp", { ascending: false });

    if (error) throw error;
    if (!txns || txns.length === 0) return [];

    const txnIds = txns.map((t: any) => t.transaction_id || t.id);
    const { data: allItems } = await supabase
      .from("transaction_items")
      .select("*, inventory(item_name)")
      .in("transaction_id", txnIds);

    const byTxn = new Map<number, any[]>();
    for (const item of allItems || []) {
      const tId = item.transaction_id;
      if (!byTxn.has(tId)) byTxn.set(tId, []);
      byTxn.get(tId)!.push({
        ...item,
        item_name: item.item_name || item.inventory?.item_name,
      });
    }

    return txns.map((t: any) => {
      const currentId = t.transaction_id || t.id;
      return {
        ...t,
        fee_type_name: t.fee_types?.name,
        items: byTxn.get(currentId) || [],
      };
    });
  },

  async getForApplicant(applicantId: number) {
    const { data: txns, error } = await supabase
      .from("transactions")
      .select("*, fee_types(name)")
      .eq("applicant_id", applicantId)
      .order("timestamp", { ascending: false });

    if (error) throw error;
    if (!txns || txns.length === 0) return [];

    const txnIds = txns.map((t: any) => t.transaction_id || t.id);
    const { data: allItems } = await supabase
      .from("transaction_items")
      .select("*, inventory(item_name)")
      .in("transaction_id", txnIds);

    const byTxn = new Map<number, any[]>();
    for (const item of allItems || []) {
      const tId = item.transaction_id;
      if (!byTxn.has(tId)) byTxn.set(tId, []);
      byTxn.get(tId)!.push({
        ...item,
        item_name: item.item_name || item.inventory?.item_name,
      });
    }

    return txns.map((t: any) => {
      const currentId = t.transaction_id || t.id;
      return {
        ...t,
        fee_type_name: t.fee_types?.name,
        items: byTxn.get(currentId) || [],
      };
    });
  },
};

// ─── ADMIN ANALYTICS ─────────────────────────────────────────────────────────
export const adminAPI = {
  async getStats() {
    // Parallel queries for all revenue streams, expenses, and supporting data.
    const [
      storeResult, // STORE_PURCHASE txns + nested items (revenue + COGS)
      schoolFeeResult, // FEES_CASH_COLLECTION (tuition / standard fees / admin income)
      schoolBundleResult, // ACCEPTANCE_FEE + BUNDLE_PURCHASE (registrations, forms)
      expenseResult, // Recorded expenses
      feesOwedResult, // student_fees ledger for uncollected fees
      bundleBalancesResult, // outstanding registration package balances
      countResult, // total non-voided transaction count
    ] = await Promise.all([
      supabase
        .from("transactions")
        .select(
          "amount_paid, transaction_items(quantity, item_id, total_price, unit_price)",
        )
        .eq("type", "STORE_PURCHASE")
        .neq("status", "VOIDED"),
      supabase
        .from("transactions")
        .select("amount_paid")
        .eq("type", "FEES_CASH_COLLECTION")
        .neq("status", "VOIDED"),
      supabase
        .from("transactions")
        .select(
          "amount_paid, transaction_items(quantity, item_id, total_price, unit_price)",
        )
        .in("type", ["ACCEPTANCE_FEE", "BUNDLE_PURCHASE"])
        .neq("status", "VOIDED"),
      supabase.from("expenses").select("amount"),
      // Use the live ledger aggregate (amount_due − amount_paid) rather than the
      // denormalised students.current_fees_owed column which can drift over time.
      supabase.from("student_fees").select("amount_due, amount_paid"),
      supabase
        .from("ledger_entries")
        .select("fee_type_name, amount")
        .eq("entry_type", "debit")
        .ilike("fee_type_name", "%Remaining Balance%"),
      supabase
        .from("transactions")
        .select("transaction_id", { count: "exact", head: true })
        .neq("status", "VOIDED"),
    ]);

    const { data: invData } = await supabase
      .from("inventory")
      .select("item_id, cost_price");

    const costMap = new Map(
      (invData || []).map((i: any) => [i.item_id, Number(i.cost_price)]),
    );

    // ── Direct POS Store Revenue ──────────────────────────────────────────────
    const directStoreSales = (storeResult.data || []).reduce(
      (accumulator: number, tx: any) => {
        if (tx.status === "voided" || tx.is_voided === true) return accumulator;
        if (tx.status === "VOIDED" || tx.status === "CANCELLED")
          return accumulator;
        return accumulator + Number(tx.amount_paid);
      },
      0,
    );

    // ── Acceptance & Bundle Revenue Split Behind the Scenes ──────────────────
    // Store Revenue = Selling prices of physical items included (Holy Bible, Manual, Uniforms, etc.)
    // School Revenue = Remaining balance (Admin/Overhead)
    let bundleStoreRevenue = 0;
    let bundleSchoolRevenue = 0;
    let bundleCOGS = 0;

    for (const t of schoolBundleResult.data || []) {
      if (
        t.status === "voided" ||
        t.is_voided === true ||
        t.status === "VOIDED" ||
        t.status === "CANCELLED"
      )
        continue;
      const paid = Number(t.amount_paid);
      const items = t.transaction_items || [];
      const physicalSellingPriceTotal = items.reduce(
        (sum: number, ti: any) =>
          sum +
          Number(
            ti.total_price || Number(ti.unit_price) * Number(ti.quantity) || 0,
          ),
        0,
      );

      const storePortion = Math.min(paid, physicalSellingPriceTotal);
      const schoolPortion = Math.max(0, paid - storePortion);

      bundleStoreRevenue += storePortion;
      bundleSchoolRevenue += schoolPortion;

      // COGS for physical bundle items
      for (const ti of items) {
        bundleCOGS += Number(ti.quantity || 0) * (costMap.get(ti.item_id) || 0);
      }
    }

    // ── Store Revenue (Direct POS + Physical Bundle Items) ────────────────────
    const storeRevenue = directStoreSales + bundleStoreRevenue;

    // ── COGS (Direct Store Purchases + Physical Bundle Items) ─────────────────
    const directCOGS = (storeResult.data || []).reduce(
      (txnSum: number, t: any) => {
        if (
          t.status === "voided" ||
          t.is_voided === true ||
          t.status === "VOIDED" ||
          t.status === "CANCELLED"
        )
          return txnSum;
        return (
          txnSum +
          (t.transaction_items || []).reduce(
            (itemSum: number, ti: any) =>
              itemSum +
              (Number(ti.quantity) || 0) * (costMap.get(ti.item_id) || 0),
            0,
          )
        );
      },
      0,
    );
    const cogs = directCOGS + bundleCOGS;

    // ── School Revenue (Tuition + Admin Income + Bundle Overhead/Tuition) ─────
    const feesCollected = (schoolFeeResult.data || []).reduce(
      (accumulator: number, tx: any) => {
        if (tx.status === "voided" || tx.is_voided === true) return accumulator;
        if (tx.status === "VOIDED" || tx.status === "CANCELLED")
          return accumulator;
        return accumulator + Number(tx.amount_paid);
      },
      0,
    );
    const schoolRevenue = feesCollected + bundleSchoolRevenue;

    // ── Total Expenses ────────────────────────────────────────────────────────
    const totalExpenses = (expenseResult.data || []).reduce(
      (s: number, e: any) => s + Number(e.amount),
      0,
    );

    // ── Aggregate metrics ─────────────────────────────────────────────────────
    const totalIncome = schoolRevenue + storeRevenue;
    const netBalance = totalIncome - totalExpenses;

    const profit = storeRevenue - cogs;
    const profitMargin =
      storeRevenue > 0 ? ((profit / storeRevenue) * 100).toFixed(2) : "0";
    const feeHeadOutstanding = (feesOwedResult.data || []).reduce(
      (s: number, sf: any) =>
        s + Math.max(0, Number(sf.amount_due) - Number(sf.amount_paid)),
      0,
    );
    const bundleOutstanding = (bundleBalancesResult.data || []).reduce(
      (sum: number, entry: any) =>
        String(entry.fee_type_name || "").startsWith("Class Fee — ")
          ? sum
          : sum + Number(entry.amount || 0),
      0,
    );
    const uncollectedFees = feeHeadOutstanding + bundleOutstanding;
    return {
      // ── 5 key dashboard metrics ──
      totalIncome,
      totalExpenses,
      netBalance,
      schoolRevenue,
      storeRevenue,
      // ── supporting / legacy fields ──
      feesCollected,
      bundleRevenue: bundleSchoolRevenue,
      cogs,
      profit,
      profitMargin,
      uncollectedFees,
      transactionCount: countResult.count || 0,
    };
  },
  async getDailySales(days: number = 30) {
    const since = new Date();
    since.setDate(since.getDate() - days);
    const { data, error } = await supabase
      .from("transactions")
      .select(
        "timestamp, type, amount_paid, transaction_items(quantity, total_price, unit_price)",
      )
      .gte("timestamp", since.toISOString())
      .neq("status", "VOIDED")
      .order("timestamp");
    if (error) throw error;
    const grouped: Record<string, any> = {};
    for (const t of data || []) {
      const date = t.timestamp.slice(0, 10);
      if (!grouped[date])
        grouped[date] = { store_sales: 0, fees_collected: 0, total: 0 };
      const amt = Number(t.amount_paid);
      grouped[date].total += amt;

      if (t.type === "STORE_PURCHASE") {
        grouped[date].store_sales += amt;
      } else if (t.type === "FEES_CASH_COLLECTION") {
        grouped[date].fees_collected += amt;
      } else if (t.type === "ACCEPTANCE_FEE" || t.type === "BUNDLE_PURCHASE") {
        const physicalTotal = (t.transaction_items || []).reduce(
          (sum: number, ti: any) =>
            sum +
            Number(
              ti.total_price ||
                Number(ti.unit_price) * Number(ti.quantity) ||
                0,
            ),
          0,
        );
        const storePortion = Math.min(amt, physicalTotal);
        const schoolPortion = Math.max(0, amt - storePortion);
        grouped[date].store_sales += storePortion;
        grouped[date].fees_collected += schoolPortion;
      } else {
        grouped[date].fees_collected += amt;
      }
    }
    return Object.entries(grouped)
      .map(([date, vals]) => ({ date, ...vals }))
      .reverse();
  },
  async getClassRevenue() {
    const { data, error } = await supabase
      .from("transactions")
      .select("amount_paid, students(student_class)")
      .neq("status", "VOIDED");
    if (error) throw error;
    const grouped: Record<string, any> = {};
    for (const t of data || []) {
      const cls = (t.students as any)?.student_class || "Unknown";
      if (!grouped[cls])
        grouped[cls] = { total_revenue: 0, transaction_count: 0 };
      grouped[cls].total_revenue += Number(t.amount_paid);
      grouped[cls].transaction_count += 1;
    }
    return Object.entries(grouped)
      .map(([student_class, vals]) => ({ student_class, ...vals }))
      .sort((a, b) => b.total_revenue - a.total_revenue);
  },
  async getTopProducts(limit: number = 10) {
    // Scope to STORE_PURCHASE transactions only — bundle/acceptance physical items
    // and any overhead service lines (item_id = null) must not appear here.
    const { data: storeTxns, error } = await supabase
      .from("transactions")
      .select(
        "transaction_id, transaction_items(item_id, quantity, total_price, inventory(item_name))",
      )
      .eq("type", "STORE_PURCHASE")
      .neq("status", "VOIDED");
    if (error) throw error;

    // Flatten + exclude any null item_id rows that may exist in historical data
    const allItems = (storeTxns || [])
      .flatMap((t: any) => t.transaction_items || [])
      .filter((ti: any) => ti.item_id != null);

    const grouped: Record<number, any> = {};
    for (const ti of allItems) {
      const id = ti.item_id;
      if (!grouped[id])
        grouped[id] = {
          item_name: (ti.inventory as any)?.item_name || "Unknown",
          total_quantity: 0,
          total_revenue: 0,
        };
      grouped[id].total_quantity += ti.quantity;
      grouped[id].total_revenue += Number(ti.total_price);
    }
    return Object.values(grouped)
      .sort((a, b) => b.total_revenue - a.total_revenue)
      .slice(0, limit);
  },
  async getInventoryValuation() {
    const { data, error } = await supabase
      .from("inventory")
      .select("item_id, stock_quantity, cost_price, selling_price");
    if (error) throw error;
    const items = data || [];
    return {
      item_count: items.length,
      total_units: items.reduce((s: number, i: any) => s + i.stock_quantity, 0),
      total_cost_value: items.reduce(
        (s: number, i: any) => s + i.stock_quantity * Number(i.cost_price),
        0,
      ),
      total_retail_value: items.reduce(
        (s: number, i: any) => s + i.stock_quantity * Number(i.selling_price),
        0,
      ),
    };
  },
};

// ─── USERS ────────────────────────────────────────────────────────────────────
export const userAPI = {
  async getAll() {
    const { data, error } = await supabase
      .from("pos_users")
      .select("*")
      .order("username");
    if (error) throw error;
    return data || [];
  },
  async create(data: {
    username: string;
    password: string;
    pin: string;
    role: string;
  }) {
    const { error } = await supabase.from("pos_users").insert({
      username: data.username,
      password: data.password,
      pin: data.pin,
      role: data.role,
      is_active: true,
    });
    if (error) return { success: false, error: error.message };
    return { success: true };
  },
  async update(
    id: number,
    data: { username: string; pin: string; isActive: boolean },
  ) {
    const { error } = await supabase
      .from("pos_users")
      .update({
        username: data.username,
        pin: data.pin,
        is_active: data.isActive,
      })
      .eq("id", id);
    if (error) throw error;
    return { success: true };
  },
  async resetPassword(id: number, password: string) {
    const { error } = await supabase
      .from("pos_users")
      .update({ password })
      .eq("id", id);
    if (error) throw error;
    return { success: true };
  },
  async resetPin(id: number, pin: string) {
    const { error } = await supabase
      .from("pos_users")
      .update({ pin })
      .eq("id", id);
    if (error) throw error;
    return { success: true };
  },
};

// ─── BUNDLES ──────────────────────────────────────────────────────────────────
// ─── Bundle category localStorage cache ───────────────────────────────────────
// Persists class_category + coaching_addon locally when DB columns not yet migrated.
type BundleCacheEntry = {
  class_category: string | null;
  coaching_addon: boolean;
  target_class?: string | null;
  department_stream?: string | null;
};
function getBundleCategoryCache(): Record<number, BundleCacheEntry> {
  try {
    return JSON.parse(localStorage.getItem(LS_BUNDLE_CATEGORY_CACHE) || "{}");
  } catch {
    return {};
  }
}
function saveBundleCategoryCache(id: number, entry: BundleCacheEntry) {
  const c = getBundleCategoryCache();
  c[id] = entry;
  localStorage.setItem(LS_BUNDLE_CATEGORY_CACHE, JSON.stringify(c));
}
function clearBundleCategoryCache(id: number) {
  const c = getBundleCategoryCache();
  delete c[id];
  localStorage.setItem(LS_BUNDLE_CATEGORY_CACHE, JSON.stringify(c));
}

function mapBundleItems(bundle_items: any[]) {
  return (bundle_items || []).map((bi: any) => ({
    id: bi.id,
    item_id: bi.inventory?.item_id ?? bi.item_id,
    item_name: bi.inventory?.item_name,
    selling_price: Number(bi.inventory?.selling_price || 0),
    stock_quantity: bi.inventory?.stock_quantity || 0,
    applicable_classes:
      Array.isArray(bi.inventory?.applicable_classes) &&
      bi.inventory.applicable_classes.length > 0
        ? bi.inventory.applicable_classes
        : ["All"],
    quantity: bi.quantity,
  }));
}

function normalizeClassTag(value: unknown): string {
  return String(value || "")
    .trim()
    .replace(/^#/, "")
    .replace(/[\s._-]+/g, "")
    .toUpperCase();
}

function itemFitsClass(
  item: any,
  studentClass?: string | null,
  studentTags: string[] = [],
): boolean {
  const tags = Array.isArray(item?.applicable_classes)
    ? item.applicable_classes
    : [];
  if (tags.length === 0) return true;
  const normalizedTags = tags.map(normalizeClassTag);
  if (normalizedTags.some((tag: string) => tag === "ALL" || tag === "GENERAL"))
    return true;
  const studentEligibilityTags = [studentClass, ...studentTags]
    .filter(Boolean)
    .map(normalizeClassTag)
    .filter(Boolean);
  if (studentEligibilityTags.length === 0) return false;
  return normalizedTags.some((itemTag: string) =>
    studentEligibilityTags.some(
      (studentTag: string) =>
        studentTag === itemTag ||
        studentTag.startsWith(itemTag) ||
        itemTag.startsWith(studentTag),
    ),
  );
}

async function enrichMissingInventory(
  items: ReturnType<typeof mapBundleItems>,
) {
  const missing = items.filter((i) => !i.item_name && i.item_id);
  if (missing.length === 0) return items;
  const ids = Array.from(new Set(missing.map((i) => i.item_id!)));
  const { data } = await supabase
    .from("inventory")
    .select(
      "item_id, item_name, selling_price, stock_quantity, applicable_classes",
    )
    .in("item_id", ids);
  const map = new Map((data || []).map((r: any) => [r.item_id, r]));
  return items.map((i) => {
    if (i.item_name || !i.item_id) return i;
    const inv = map.get(i.item_id);
    if (!inv) return i;
    return {
      ...i,
      item_name: inv.item_name,
      selling_price: Number(inv.selling_price || 0),
      stock_quantity: inv.stock_quantity || 0,
      applicable_classes:
        Array.isArray(inv.applicable_classes) &&
        inv.applicable_classes.length > 0
          ? inv.applicable_classes
          : ["All"],
    };
  });
}

const normalizeBundleRecord = (bundle: any) => {
  const legacyStatus = [
    "New Applicants Only",
    "Returning Students Only",
  ].includes(bundle.applicable_to)
    ? bundle.applicable_to
    : null;
  const legacyResidency =
    bundle.student_type === "Day Only" ||
    bundle.student_type === "Boarding Only"
      ? bundle.student_type
      : "All Students";
  const bundleType =
    bundle.bundle_type === "acceptance" || bundle.bundle_type === "custom"
      ? bundle.bundle_type
      : "registration";

  return {
    ...bundle,
    bundle_type: bundleType,
    applicable_student_status:
      bundle.applicable_student_status ||
      legacyStatus ||
      (bundle.bundle_type === "returning_registration"
        ? "Returning Students Only"
        : bundle.bundle_type === "acceptance"
          ? "New Applicants Only"
          : "All Students"),
    applicable_to:
      bundle.applicable_student_status &&
      ["All Students", "Day Only", "Boarding Only"].includes(
        bundle.applicable_to,
      )
        ? bundle.applicable_to
        : ["Day Only", "Boarding Only"].includes(bundle.applicable_to)
          ? bundle.applicable_to
          : legacyResidency,
  };
};

export const bundleAPI = {
  async getAll() {
    const { data, error } = await supabase
      .from("bundles")
      .select(
        "*, bundle_items(*, inventory(item_id, item_name, selling_price, stock_quantity, applicable_classes))",
      )
      .order("created_at", { ascending: false });
    if (error) throw error;
    const cache = getBundleCategoryCache();
    const bundles = await Promise.all(
      (data || []).map(async (b: any) => {
        const cached = cache[b.id];
        const items = await enrichMissingInventory(
          mapBundleItems(b.bundle_items),
        );
        return {
          ...normalizeBundleRecord(b),
          class_category: b.class_category || cached?.class_category || null,
          target_class: b.target_class || cached?.target_class || null,
          department_stream:
            b.department_stream || cached?.department_stream || null,
          coaching_addon: b.coaching_addon ?? cached?.coaching_addon ?? false,
          items,
        };
      }),
    );
    return bundles;
  },
  async getById(id: number) {
    const { data, error } = await supabase
      .from("bundles")
      .select(
        "*, bundle_items(*, inventory(item_id, item_name, selling_price, stock_quantity, applicable_classes))",
      )
      .eq("id", id)
      .single();
    if (error) throw error;
    const cached = getBundleCategoryCache()[id];
    const items = await enrichMissingInventory(
      mapBundleItems(data.bundle_items),
    );
    return {
      ...normalizeBundleRecord(data),
      class_category: data.class_category || cached?.class_category || null,
      target_class: data.target_class || cached?.target_class || null,
      department_stream:
        data.department_stream || cached?.department_stream || null,
      coaching_addon: data.coaching_addon ?? cached?.coaching_addon ?? false,
      items,
    };
  },
  async checkSchemaHasCategory(): Promise<boolean> {
    const { error } = await supabase
      .from("bundles")
      .select(
        "class_category, target_class, department_stream, applicable_student_status, applicable_to",
      )
      .limit(1);
    if (!error) return true;
    return !(
      error.message.toLowerCase().includes("does not exist") ||
      error.message.includes("42703") ||
      error.message.includes("PGRST204")
    );
  },
  async create(data: {
    name: string;
    description?: string;
    basePrice: number;
    bundleType:
      | "acceptance"
      | "registration"
      | "returning_registration"
      | "custom";
    applicableTo?: string;
    applicableStudentStatus?: string;
    classCategory?: string | null;
    targetClass?: string | null;
    departmentStream?: string | null;
    coachingAddon?: boolean;
    items: { itemId: number; quantity: number }[];
  }) {
    const basePayload = {
      name: data.name,
      description: data.description || null,
      base_price: data.basePrice,
      bundle_type:
        data.bundleType === "acceptance" || data.bundleType === "custom"
          ? data.bundleType
          : "registration",
      applicable_to: data.applicableTo || "All Students",
      applicable_student_status: data.applicableStudentStatus || "All Students",
    };
    const fullPayload = {
      ...basePayload,
      class_category: data.classCategory || null,
      target_class: data.targetClass || null,
      department_stream: data.departmentStream || null,
      coaching_addon: data.coachingAddon ?? false,
    };
    let res = await supabase
      .from("bundles")
      .insert(fullPayload)
      .select("id")
      .single();
    if (res.error)
      res = await supabase
        .from("bundles")
        .insert(basePayload)
        .select("id")
        .single();
    if (res.error) return { success: false, error: res.error.message };
    const bundle = res.data as any;
    const itemRows = data.items.map((i) => ({
      bundle_id: bundle.id,
      item_id: i.itemId,
      quantity: i.quantity,
    }));
    const { error: itemError } = await supabase
      .from("bundle_items")
      .insert(itemRows);
    if (itemError) return { success: false, error: itemError.message };
    // Always persist category locally — ensures UI retains selection even if DB columns pending migration
    saveBundleCategoryCache(bundle.id, {
      class_category: data.classCategory || null,
      target_class: data.targetClass || null,
      department_stream: data.departmentStream || null,
      coaching_addon: data.coachingAddon ?? false,
    });
    return { success: true, id: bundle.id };
  },
  async update(
    id: number,
    data: {
      name: string;
      description?: string;
      basePrice: number;
      bundleType:
        | "acceptance"
        | "registration"
        | "returning_registration"
        | "custom";
      applicableTo?: string;
      applicableStudentStatus?: string;
      classCategory?: string | null;
      targetClass?: string | null;
      departmentStream?: string | null;
      coachingAddon?: boolean;
      isActive?: boolean;
      items: { itemId: number; quantity: number }[];
    },
  ) {
    const basePayload = {
      name: data.name,
      description: data.description || null,
      base_price: data.basePrice,
      bundle_type:
        data.bundleType === "acceptance" || data.bundleType === "custom"
          ? data.bundleType
          : "registration",
      is_active: data.isActive ?? true,
      applicable_to: data.applicableTo || "All Students",
      applicable_student_status: data.applicableStudentStatus || "All Students",
    };
    const fullPayload = {
      ...basePayload,
      class_category: data.classCategory || null,
      target_class: data.targetClass || null,
      department_stream: data.departmentStream || null,
      coaching_addon: data.coachingAddon ?? false,
    };
    let { error } = await supabase
      .from("bundles")
      .update(fullPayload)
      .eq("id", id);
    if (error)
      ({ error } = await supabase
        .from("bundles")
        .update(basePayload)
        .eq("id", id));
    if (error) return { success: false, error: error.message };
    // Persist category locally — retains selection even when DB column missing
    saveBundleCategoryCache(id, {
      class_category: data.classCategory || null,
      target_class: data.targetClass || null,
      department_stream: data.departmentStream || null,
      coaching_addon: data.coachingAddon ?? false,
    });
    // Delete existing items and re-insert
    await supabase.from("bundle_items").delete().eq("bundle_id", id);
    const itemRows = data.items.map((i) => ({
      bundle_id: id,
      item_id: i.itemId,
      quantity: i.quantity,
    }));
    const { error: itemError } = await supabase
      .from("bundle_items")
      .insert(itemRows);
    if (itemError) return { success: false, error: itemError.message };
    return { success: true };
  },
  async delete(id: number) {
    await supabase.from("bundle_items").delete().eq("bundle_id", id);
    const { error } = await supabase.from("bundles").delete().eq("id", id);
    if (error) return { success: false, error: error.message };
    clearBundleCategoryCache(id);
    return { success: true };
  },
};

// ─── APPLICANTS ───────────────────────────────────────────────────────────────
export const applicantAPI = {
  async getAll(filters?: {
    status?: "pending" | "eligible" | "enrolled" | "withdrawn";
    search?: string;
    departmentStream?: string;
  }) {
    let query = supabase
      .from("applicants")
      .select("*, students(name, student_class, student_id)")
      .order("created_at", { ascending: false });
    if (filters?.status) query = query.eq("status", filters.status);
    const { data, error } = await query;
    if (error) throw error;
    let results = (data || []).map((a: any) => ({
      ...a,
      parent_name: a.parent_name ?? null,
      parent_phone: a.parent_phone ?? null,
      full_name: `${a.first_name} ${a.last_name}`,
      enrolled_student_name: a.students?.name || null,
      enrolled_student_class: a.students?.student_class || null,
    }));
    if (filters?.search) {
      const tokens = filters.search
        .trim()
        .toLowerCase()
        .split(/\s+/)
        .filter(Boolean);
      results = results.filter((a: any) => {
        const searchableText = [
          a.first_name,
          a.last_name,
          a.parent_name,
          a.parent_phone,
          a.phone,
        ]
          .filter(Boolean)
          .map((value) => String(value).toLowerCase())
          .join(" ");
        return tokens.every((token) => searchableText.includes(token));
      });
    }
    if (filters?.departmentStream) {
      results = results.filter(
        (a: any) => a.department_stream === filters.departmentStream,
      );
    }
    return results;
  },
  async getById(id: number) {
    const { data, error } = await supabase
      .from("applicants")
      .select("*, students(name, student_class, student_id)")
      .eq("id", id)
      .maybeSingle();
    if (error) throw error;
    if (!data) return null;
    return {
      ...data,
      full_name: `${data.first_name} ${data.last_name}`,
      enrolled_student_name: data.students?.name || null,
      enrolled_student_class: data.students?.student_class || null,
    };
  },
  async create(data: {
    firstName: string;
    lastName: string;
    proposedClass?: string;
    phone?: string;
    parentName?: string;
    parentPhone?: string;
    notes?: string;
    studentStatus?: string;
    departmentStream?: string | null;
  }) {
    const base = {
      first_name: data.firstName,
      last_name: data.lastName,
      proposed_class: data.proposedClass || null,
      phone: data.phone || null,
      parent_name: data.parentName?.trim() || null,
      parent_phone: data.parentPhone || null,
      notes: data.notes || null,
    };
    const withStatus = { ...base, student_status: data.studentStatus || "Day" };
    const withStream = {
      ...withStatus,
      department_stream: data.departmentStream || null,
    };
    const withoutParentName = { ...base };
    delete (withoutParentName as Record<string, unknown>).parent_name;
    const withoutParentNameStatus = {
      ...withoutParentName,
      student_status: data.studentStatus || "Day",
    };
    const withoutParentNameStream = {
      ...withoutParentNameStatus,
      department_stream: data.departmentStream || null,
    };
    const insertVariants = [
      withStream,
      withStatus,
      base,
      withoutParentNameStream,
      withoutParentNameStatus,
      withoutParentName,
    ];
    let insertedId: number | undefined;
    let insertError: { message: string } | null = null;
    for (const payload of insertVariants) {
      const { data: inserted, error } = await supabase
        .from("applicants")
        .insert(payload)
        .select("id")
        .single();
      if (error) {
        insertError = error;
        continue;
      }
      insertedId = inserted.id;
      insertError = null;
      break;
    }
    if (insertError) return { success: false, error: insertError.message };
    if (insertedId === undefined)
      return { success: false, error: "Failed to create applicant" };
    return { success: true, id: insertedId };
  },
  async update(
    id: number,
    data: {
      full_name?: string;
      proposed_class?: string;
      department_stream?: string | null;
      student_status?: "Day" | "Boarding";
      parentName?: string;
      parentPhone?: string;
      parent_phone?: string | null;
    },
  ) {
    const updateData: any = { updated_at: new Date().toISOString() };
    if (data.full_name) {
      const parts = data.full_name.trim().split(/\s+/);
      updateData.first_name = parts[0] || "";
      updateData.last_name = parts.slice(1).join(" ") || "";
    }
    if (data.proposed_class !== undefined) {
      updateData.proposed_class = data.proposed_class || null;
    }
    if (data.department_stream !== undefined) {
      updateData.department_stream = data.department_stream;
    }
    if (data.student_status !== undefined) {
      updateData.student_status = data.student_status;
    }
    if (data.parentName !== undefined)
      updateData.parent_name = data.parentName.trim() || null;
    const parentPhone = data.parentPhone ?? data.parent_phone;
    if (parentPhone !== undefined)
      updateData.parent_phone = parentPhone?.trim() || null;
    const { error } = await supabase
      .from("applicants")
      .update(updateData)
      .eq("id", id);
    if (error?.message.toLowerCase().includes("parent_name")) {
      delete updateData.parent_name;
      const { error: fallbackError } = await supabase
        .from("applicants")
        .update(updateData)
        .eq("id", id);
      if (fallbackError)
        return { success: false, error: fallbackError.message };
      return { success: true };
    }
    if (error) return { success: false, error: error.message };
    return { success: true };
  },
  async markEligible(id: number) {
    const { error } = await supabase
      .from("applicants")
      .update({
        status: "eligible",
        eligible_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", id);
    if (error) return { success: false, error: error.message };
    return { success: true };
  },
  async markWithdrawn(id: number) {
    const { error } = await supabase
      .from("applicants")
      .update({ status: "withdrawn", updated_at: new Date().toISOString() })
      .eq("id", id);
    if (error) return { success: false, error: error.message };
    return { success: true };
  },
  async getApplicantsWithPaymentRecords(applicantIds: number[]) {
    if (applicantIds.length === 0) return new Set<number>();
    const [payments, transactions] = await Promise.all([
      supabase
        .from("applicant_payments")
        .select("applicant_id")
        .in("applicant_id", applicantIds),
      supabase
        .from("transactions")
        .select("applicant_id")
        .in("applicant_id", applicantIds),
    ]);
    if (payments.error) throw payments.error;
    if (transactions.error) throw transactions.error;
    return new Set<number>(
      [...(payments.data || []), ...(transactions.data || [])]
        .map((record: any) => Number(record.applicant_id))
        .filter((id) => Number.isFinite(id)),
    );
  },
  async getPaymentHistory(id: number) {
    const [payments, transactions] = await Promise.all([
      supabase
        .from("applicant_payments")
        .select(
          "id, amount_due, amount_paid, created_at, updated_at, bundles(name), fee_types(name)",
        )
        .eq("applicant_id", id),
      supabase
        .from("transactions")
        .select(
          "transaction_id, type, amount_paid, payment_mode, timestamp, notes, balance_due, status, bundles(name), fee_types(name)",
        )
        .eq("applicant_id", id)
        .order("timestamp", { ascending: false }),
    ]);
    if (payments.error) throw payments.error;
    if (transactions.error) throw transactions.error;

    const paymentRows = (payments.data || []).map((payment: any) => ({
      id: `application-${payment.id}`,
      feeType:
        payment.fee_types?.name ||
        payment.bundles?.name ||
        "Application Payment",
      amountPaid: Number(payment.amount_paid || 0),
      paymentMethod: null,
      reference: `Application payment #${payment.id}`,
      date: payment.updated_at || payment.created_at,
      remainingBalance: Math.max(
        0,
        Number(payment.amount_due || 0) - Number(payment.amount_paid || 0),
      ),
      status: null,
    }));
    const transactionRows = (transactions.data || []).map(
      (transaction: any) => ({
        id: `transaction-${transaction.transaction_id}`,
        feeType:
          transaction.fee_types?.name ||
          transaction.bundles?.name ||
          transaction.notes?.replace(
            /\s+—\s+Balance:\s*₦[\d,]+(?:\.\d+)?\s*$/i,
            "",
          ) ||
          String(transaction.type || "Payment").replace(/_/g, " "),
        amountPaid: Number(transaction.amount_paid || 0),
        paymentMethod: transaction.payment_mode || null,
        reference: `Receipt #${transaction.transaction_id}`,
        date: transaction.timestamp,
        remainingBalance: Number(transaction.balance_due || 0),
        status: transaction.status || null,
      }),
    );
    return [...paymentRows, ...transactionRows].sort(
      (first, second) =>
        new Date(second.date || 0).getTime() -
        new Date(first.date || 0).getTime(),
    );
  },
  async enroll(
    id: number,
    studentId: string,
    options: { autoAssignFees?: boolean } = {},
  ) {
    const { data: applicant, error: applicantError } = await supabase
      .from("applicants")
      .select("parent_name, parent_phone")
      .eq("id", id)
      .maybeSingle();
    if (applicantError)
      return { success: false, error: applicantError.message };
    if (!applicant)
      return { success: false, error: "Applicant not found for enrollment" };

    const { error: contactError } = await supabase
      .from("students")
      .update({
        parent_name: applicant.parent_name ?? null,
        parent_phone: applicant.parent_phone ?? null,
      })
      .eq("student_id", studentId);
    if (contactError) return { success: false, error: contactError.message };

    const { error } = await supabase
      .from("applicants")
      .update({
        status: "enrolled",
        enrolled_student_id: studentId,
        updated_at: new Date().toISOString(),
      })
      .eq("id", id);
    if (error) return { success: false, error: error.message };

    // Bridge: stamp student_id onto this applicant's transactions so that
    // checkStudentBundlePayment and store purchase history find all records for the student.
    const { error: transactionLinkError } = await supabase
      .from("transactions")
      .update({ student_id: studentId })
      .eq("applicant_id", id)
      .is("student_id", null);
    if (transactionLinkError)
      return {
        success: false,
        error: `Applicant linked, but payment transactions could not be assigned to the student: ${transactionLinkError.message}`,
      };

    // Bridge: stamp student_id onto this applicant's book issuances
    const { error: issuanceLinkError } = await supabase
      .from("student_book_issuances")
      .update({ student_id: studentId })
      .eq("applicant_id", id)
      .is("student_id", null);
    if (issuanceLinkError)
      return {
        success: false,
        error: `Applicant linked, but book issuances could not be assigned to the student: ${issuanceLinkError.message}`,
      };

    try {
      await ledgerAPI.transferApplicantEntries(id, studentId);
    } catch (transferError) {
      return {
        success: false,
        error: `Applicant linked, but payment ledger transfer failed: ${(transferError as Error).message}`,
      };
    }

    if (options.autoAssignFees !== false) {
      try {
        await studentFeeAPI.assignActiveTermFees(studentId);
      } catch (feeError) {
        return {
          success: false,
          error: `Applicant linked, but active-term fee billing failed: ${(feeError as Error).message}`,
        };
      }
    }

    // Auto-assign matching fees for the newly enrolled student
    if (options.autoAssignFees !== false) {
      try {
        await studentFeeAPI.autoAssignFeesForStudent(studentId);
      } catch (e) {
        console.warn(
          "Auto-assign fees on applicant enrollment non-fatal error:",
          e,
        );
      }
    }

    try {
      await ledgerAPI.syncStudentFeeBalances(studentId);
      await studentFeeAPI.syncStudentOwedBalance(studentId);
    } catch (feeLedgerError) {
      return {
        success: false,
        error: `Applicant linked, but student fee ledger transfer failed: ${(feeLedgerError as Error).message}`,
      };
    }

    return { success: true };
  },
  async delete(id: number) {
    const [payments, transactions] = await Promise.all([
      supabase
        .from("applicant_payments")
        .select("id")
        .eq("applicant_id", id)
        .limit(1),
      supabase
        .from("transactions")
        .select("transaction_id")
        .eq("applicant_id", id)
        .limit(1),
    ]);
    if (payments.error || transactions.error)
      return {
        success: false,
        error: payments.error?.message || transactions.error?.message,
      };
    if (
      (payments.data || []).length > 0 ||
      (transactions.data || []).length > 0
    )
      return {
        success: false,
        error:
          "This applicant has payment records and must be archived instead.",
      };

    // Clean up pending fulfillment records before deleting the applicant
    const { error: issuanceError } = await supabase
      .from("student_book_issuances")
      .delete()
      .eq("applicant_id", id)
      .in("status", ["unassigned", "pending"]);
    if (issuanceError) return { success: false, error: issuanceError.message };

    const { error } = await supabase.from("applicants").delete().eq("id", id);
    if (error) return { success: false, error: error.message };
    return { success: true };
  },
  async getPayments(applicantId: number) {
    const { data, error } = await supabase
      .from("applicant_payments")
      .select("*, bundles(name, base_price), fee_types(name)")
      .eq("applicant_id", applicantId);
    if (error) throw error;
    return (data || []).map((p: any) => ({
      ...p,
      bundle_name: p.bundles?.name || null,
      fee_name: p.fee_types?.name || null,
      balance: Number(p.amount_due) - Number(p.amount_paid),
    }));
  },
  // Return total outstanding registration bundle balance for an applicant (used in enrollment modal preview)
  async getOutstandingBalance(applicantId: number): Promise<number> {
    const [
      { data: payments, error: paymentError },
      { data: txns, error: txnError },
    ] = await Promise.all([
      supabase
        .from("applicant_payments")
        .select("amount_due, amount_paid")
        .eq("applicant_id", applicantId),
      supabase
        .from("transactions")
        .select("balance_due")
        .eq("applicant_id", applicantId)
        .in("type", [
          "BUNDLE_PURCHASE",
          "REGISTRATION_PAYMENT",
          "ACCEPTANCE_FEE",
        ])
        .gt("balance_due", 0)
        .neq("status", "VOIDED"),
    ]);
    if (paymentError) throw paymentError;
    if (txnError) throw txnError;
    if (payments && payments.length > 0) {
      return payments.reduce(
        (sum: number, payment: any) =>
          sum +
          Math.max(
            0,
            Number(payment.amount_due || 0) - Number(payment.amount_paid || 0),
          ),
        0,
      );
    }
    return (txns || []).reduce(
      (sum: number, transaction: any) =>
        sum + Number(transaction.balance_due || 0),
      0,
    );
  },
};

// ─── BUNDLE & APPLICANT PAYMENT TRANSACTIONS ───────────────────────────────────
export const bundlePaymentAPI = {
  async attachRegistrationBundleToStudent(params: {
    studentId: string;
    bundleId: number;
    includedItemIds?: number[];
    amount?: number;
  }) {
    const {
      studentId,
      bundleId,
      includedItemIds,
      amount: adjustedAmount,
    } = params;
    const [bundle, settings, studentResult] = await Promise.all([
      bundleAPI.getById(bundleId),
      settingsAPI.get(),
      supabase
        .from("students")
        .select("name, student_class")
        .eq("student_id", studentId)
        .single(),
    ]);
    if (studentResult.error) throw studentResult.error;
    if (
      !["registration", "returning_registration"].includes(
        bundle.bundle_type,
      ) ||
      !bundle.is_active
    )
      throw new Error("Select an active registration package.");

    const academicTerm = settings.current_term || "First Term";
    const { data: existing, error: existingError } = await supabase
      .from("transactions")
      .select("transaction_id, balance_due, academic_term")
      .eq("student_id", studentId)
      .eq("bundle_id", bundleId)
      .eq("type", "BUNDLE_PURCHASE")
      .gt("balance_due", 0);
    if (existingError) throw existingError;
    if (
      (existing || []).some(
        (transaction: any) => transaction.academic_term === academicTerm,
      )
    ) {
      throw new Error(
        "This student already has an unpaid charge for this package and term.",
      );
    }

    const selectedItems = (bundle.items || []).filter(
      (item: any) => !includedItemIds || includedItemIds.includes(item.item_id),
    );
    const amount = Number(adjustedAmount ?? bundle.base_price);
    if (!Number.isFinite(amount) || amount <= 0)
      throw new Error("This registration package has no valid charge amount.");
    const transaction = await tryInsertTxn({
      student_id: studentId,
      type: "BUNDLE_PURCHASE",
      amount_paid: 0,
      balance_due: amount,
      bundle_id: bundleId,
      academic_term: academicTerm,
      target_class: studentResult.data.student_class,
      customer_name: studentResult.data.name,
      notes: `Unpaid Registration Package — ${bundle.name}${includedItemIds ? ` — Items: ${selectedItems.map((item: any) => item.item_id).join(",")}` : ""}`,
    });
    const feeTypeName = `Registration Package — ${bundle.name}`;
    const { error: entryError } = await supabase.from("ledger_entries").insert({
      student_id: studentId,
      transaction_id: transaction.transaction_id,
      entry_type: "debit",
      fee_type_name: `${feeTypeName} Remaining Balance`,
      amount,
      academic_term: academicTerm,
    });
    if (entryError) throw entryError;

    if (selectedItems.length > 0) {
      const itemRows = selectedItems.map((item: any) => ({
        transaction_id: transaction.transaction_id,
        item_id: item.item_id,
        item_name: item.item_name,
        quantity: item.quantity,
        unit_price: Number(item.selling_price) || 0,
        total_price:
          (Number(item.selling_price) || 0) * Number(item.quantity || 1),
      }));
      const { error: itemError } = await supabase
        .from("transaction_items")
        .insert(itemRows);
      if (itemError) throw itemError;

      const issuanceRows = selectedItems.map((item: any) => ({
        student_id: studentId,
        transaction_id: transaction.transaction_id,
        item_id: item.item_id,
        book_name: item.item_name,
        item_name: item.item_name,
        bundle_name: bundle.name,
        quantity: item.quantity,
        status: "unassigned",
        stock_deducted: false,
      }));
      const { error: issuanceError } = await supabase
        .from("student_book_issuances")
        .insert(issuanceRows);
      if (issuanceError) throw issuanceError;
    }

    await studentFeeAPI.syncStudentOwedBalance(studentId);
    return { success: true, transactionId: transaction.transaction_id };
  },

  // Process a bundle payment for an applicant or enrolled student.
  async processBundlePayment(params: {
    applicantId?: number;
    studentId?: string;
    bundleId: number;
    shiftId: number;
    amountPaid: number;
    totalAmount?: number;
    discountAmount?: number;
    discountReason?: string;
    paymentMode: "Cash" | "POS_Transfer";
    minPartialFloor: number;
    customerName?: string;
    targetClass?: string;
    studentTags?: string[];
    clientTransactionId?: string;
    items?: {
      item_id: number;
      item_name: string;
      quantity: number;
      selling_price: number;
    }[];
  }) {
    const {
      applicantId,
      studentId,
      bundleId,
      shiftId,
      amountPaid,
      totalAmount,
      discountAmount = 0,
      discountReason,
      paymentMode,
      minPartialFloor,
      customerName,
      targetClass,
      studentTags = [],
      items,
      clientTransactionId = crypto.randomUUID(),
    } = params;

    // Get bundle details
    const bundle = await bundleAPI.getById(bundleId);
    if (!bundle) throw new Error("Bundle not found");

    const grossTotalDue = Number(totalAmount ?? bundle.base_price);
    if (!Number.isFinite(grossTotalDue) || grossTotalDue < 0)
      throw new Error("Bundle total must be a valid non-negative amount.");
    if (!Number.isFinite(discountAmount) || discountAmount < 0)
      throw new Error("Discount must be a valid non-negative amount.");
    if (discountAmount > grossTotalDue)
      throw new Error("Discount cannot exceed the bundle total.");
    if (!Number.isFinite(amountPaid) || amountPaid < 0)
      throw new Error("Payment amount must be a valid non-negative amount.");
    if (!Number.isFinite(minPartialFloor) || minPartialFloor < 0)
      throw new Error("Minimum partial payment must be a valid amount.");
    const netTotalDue = Math.max(0, grossTotalDue - discountAmount);
    const settings = await settingsAPI.get();
    const academicTerm = settings.current_term || "First Term";

    let amountDue = netTotalDue;
    let alreadyPaid = 0;
    let paymentRecordId: number | null = null;

    if (applicantId) {
      const { data: existingPayment, error: existingPaymentError } =
        await supabase
          .from("applicant_payments")
          .select("*")
          .eq("applicant_id", applicantId)
          .eq("bundle_id", bundleId)
          .maybeSingle();
      if (existingPaymentError) throw existingPaymentError;

      if (existingPayment) {
        paymentRecordId = existingPayment.id;
        amountDue = Number(existingPayment.amount_due);
        alreadyPaid = Number(existingPayment.amount_paid);
        if (discountAmount > 0) {
          if (discountAmount > amountDue - alreadyPaid)
            throw new Error(
              "Discount cannot exceed the remaining bundle balance.",
            );
          amountDue = Math.max(0, amountDue - discountAmount);
        }
      }
    }

    if (amountPaid < amountDue && amountPaid < minPartialFloor) {
      throw new Error(
        `Partial payment must be at least ₦${minPartialFloor.toLocaleString("en-NG")}`,
      );
    }
    const newTotalPaid = alreadyPaid + amountPaid;
    if (newTotalPaid > amountDue + 0.01) {
      throw new Error(
        `Payment of ₦${amountPaid.toLocaleString("en-NG")} exceeds balance of ₦${(amountDue - alreadyPaid).toLocaleString("en-NG")}`,
      );
    }

    // Create transaction
    const txnType =
      bundle.bundle_type === "acceptance"
        ? "ACCEPTANCE_FEE"
        : "BUNDLE_PURCHASE";
    const balanceDue = Math.max(0, amountDue - newTotalPaid);
    // Filter bundle items by targetClass if student class is specified
    const requestedItems = items === undefined ? bundle.items || [] : items;
    const applicableBundleItems = requestedItems.filter((item: any) =>
      itemFitsClass(item, targetClass, studentTags),
    );

    // Live stock check: never decrement or hand off items that are actually out of stock.
    // Cap each item's quantity to what's really on the shelf and drop items with none left.
    const bundleItemIds = applicableBundleItems.map(
      (item: any) => item.item_id,
    );
    const liveStock = await inventoryAPI.getStockLevels(bundleItemIds);
    const inStockItems = applicableBundleItems
      .map((item: any) => {
        const available = liveStock[item.item_id] ?? 0;
        return {
          ...item,
          quantity: Math.max(0, Math.min(item.quantity, available)),
        };
      })
      .filter((item: any) => item.quantity > 0);

    // Persist ALL applicable physical bundle items in transaction_items with selling prices
    // This logs the physical items directly to the student's store purchase history and drives the behind-the-scenes revenue split.
    const allItemRows = applicableBundleItems.map((item: any) => ({
      item_id: item.item_id,
      item_name: item.item_name,
      quantity: item.quantity,
      unit_price: Number(item.selling_price) || 0,
      total_price:
        (Number(item.selling_price) || 0) * (Number(item.quantity) || 1),
    }));
    // Track ALL applicable bundle items in student_book_issuances for fulfillment tracking.
    // In-stock items are marked stock_deducted=true (already decremented above).
    // Out-of-stock items are stock_deducted=false (will be decremented at fulfillment).
    const allIssuanceRows = applicableBundleItems.map((item: any) => {
      const available = liveStock[item.item_id] ?? 0;
      const wasInStock = available > 0;
      return {
        applicant_id: applicantId || null,
        student_id: studentId || null,
        item_id: item.item_id,
        book_name: item.item_name,
        item_name: item.item_name,
        bundle_name: bundle.name,
        quantity: item.quantity,
        status: wasInStock ? "assigned" : "unassigned",
        stock_deducted: wasInStock,
      };
    });
    const receiptItems = inStockItems.map((item: any) => ({
      item_name: item.item_name,
      quantity: item.quantity,
    }));

    // Double-entry ledger for bundle/acceptance fee payment
    const ledgerStudentId =
      studentId || (applicantId ? `applicant_${applicantId}` : null);
    const remainingBalance = Math.max(0, amountDue - newTotalPaid);
    const ledgerEntries = ledgerStudentId
      ? discountAmount > 0
        ? [
            {
              student_id: ledgerStudentId,
              entry_type: "debit",
              fee_type_name: bundle.name || "Acceptance Fee",
              amount: grossTotalDue,
            },
            {
              student_id: ledgerStudentId,
              entry_type: "credit",
              fee_type_name: `${bundle.name || "Acceptance Fee"} Concession`,
              amount: discountAmount,
              payment_mode: paymentMode,
            },
            ...(amountPaid > 0
              ? [
                  {
                    student_id: ledgerStudentId,
                    entry_type: "credit",
                    fee_type_name: bundle.name || "Acceptance Fee",
                    amount: amountPaid,
                    payment_mode: paymentMode,
                  },
                ]
              : []),
            ...(remainingBalance > 0
              ? [
                  {
                    student_id: ledgerStudentId,
                    entry_type: "debit",
                    fee_type_name: `${bundle.name} Remaining Balance`,
                    amount: remainingBalance,
                  },
                  {
                    student_id: ledgerStudentId,
                    entry_type: "credit",
                    fee_type_name: `${bundle.name} Remaining Balance Offset`,
                    amount: remainingBalance,
                  },
                ]
              : []),
          ]
        : [
            {
              student_id: ledgerStudentId,
              entry_type: "debit",
              fee_type_name: bundle.name || "Acceptance Fee",
              amount: amountPaid,
            },
            {
              student_id: ledgerStudentId,
              entry_type: "credit",
              fee_type_name: bundle.name || "Acceptance Fee",
              amount: amountPaid,
              payment_mode: paymentMode,
            },
            ...(remainingBalance > 0
              ? [
                  {
                    student_id: ledgerStudentId,
                    entry_type: "debit",
                    fee_type_name: `${bundle.name} Remaining Balance`,
                    amount: remainingBalance,
                  },
                ]
              : []),
          ]
      : [];
    const checkoutResult = await commitCashierCheckout({
      clientTransactionId,
      request: {
        kind: "BUNDLE_PAYMENT",
        applicantId,
        studentId,
        bundleId,
        shiftId,
        amountPaid,
        amountDue,
        grossTotalDue,
        discountAmount,
        discountReason: discountReason?.trim() || null,
        paymentMode,
        items: requestedItems,
        targetClass,
        studentTags,
      },
      transaction: {
        applicant_id: applicantId ?? null,
        student_id: studentId || null,
        shift_id: shiftId,
        type: txnType,
        amount_paid: amountPaid,
        discount_amount: discountAmount,
        original_bill_amount: grossTotalDue,
        discount_reason: discountReason?.trim() || null,
        payment_mode: paymentMode,
        bundle_id: bundleId,
        notes: `${bundle.name} - ${newTotalPaid >= amountDue ? "Full" : "Partial"} Payment`,
        customer_name: customerName || null,
        target_class: targetClass || null,
        academic_term: academicTerm,
        balance_due: remainingBalance,
      },
      items: allItemRows,
      issuances: allIssuanceRows,
      stockChanges: inStockItems.map(({ item_id, quantity }) => ({
        item_id,
        quantity,
      })),
      ledgerEntries,
      applicantPayment:
        applicantId !== undefined
          ? {
              ...(paymentRecordId ? { id: paymentRecordId } : {}),
              applicant_id: applicantId,
              bundle_id: bundleId,
              expected_amount_paid: alreadyPaid,
              amount_due: amountDue,
              amount_paid: newTotalPaid,
            }
          : null,
      markApplicantEligible:
        applicantId &&
        (newTotalPaid >= minPartialFloor || remainingBalance <= 0)
          ? applicantId
          : null,
    });
    const transactionId = checkoutResult.transactionId;
    if (studentId) {
      await ledgerAPI.syncStudentFeeBalances(studentId);
      await studentFeeAPI.syncStudentOwedBalance(studentId);
    }
    let responseItems = receiptItems;
    if (checkoutResult.duplicate) {
      const { data: existingItems, error: existingItemsError } = await supabase
        .from("transaction_items")
        .select("item_name, quantity")
        .eq("transaction_id", transactionId);
      if (existingItemsError) throw existingItemsError;
      responseItems = (existingItems || []).map((item: any) => ({
        item_name: item.item_name,
        quantity: Number(item.quantity || 0),
      }));
    }
    const responseBalance = checkoutResult.duplicate
      ? Number(checkoutResult.transaction.balance_due || 0)
      : remainingBalance;

    return {
      success: true,
      transactionId,
      items: responseItems,
      total: amountPaid,
      balance: responseBalance,
      isFullPayment: responseBalance <= 0,
    };
  },

  // Process a flat ₦3,000 admission form payment for an applicant.
  // Routes to Store Revenue if sold as physical inventory (e.g. Hard Copy Admission Form),
  // otherwise credits to School Administrative Income by default.
  async processFormPayment(params: {
    applicantId: number;
    shiftId: number;
    paymentMode: "Cash" | "POS_Transfer";
    clientTransactionId?: string;
  }) {
    const {
      applicantId,
      shiftId,
      paymentMode,
      clientTransactionId = crypto.randomUUID(),
    } = params;
    const FORM_PRICE = 3000;

    // Auto-fetch applicant to stamp name/class snapshot
    const { data: applicantRow, error: applicantError } = await supabase
      .from("applicants")
      .select("first_name, last_name, proposed_class")
      .eq("id", applicantId)
      .single();
    if (applicantError) throw applicantError;
    const customerName = applicantRow
      ? `${applicantRow.first_name} ${applicantRow.last_name}`
      : null;
    const targetClass = applicantRow?.proposed_class || null;

    // Check if an "Admission Form" exists in physical inventory with active stock
    const { data: formItems, error: formItemsError } = await supabase
      .from("inventory")
      .select("item_id, stock_quantity, item_name, selling_price")
      .ilike("item_name", "%admission form%")
      .limit(1);
    if (formItemsError) throw formItemsError;
    const formItem = formItems?.[0] as any;
    let isPhysicalInventory = !!formItem && Number(formItem.stock_quantity) > 0;

    // Route revenue: Store Revenue if physical inventory, otherwise School Administrative Income by default
    const txnType = "FORM_FEE";
    const notes = isPhysicalInventory
      ? "Admission Form Purchase (Physical Store Inventory)"
      : "Admission Form Fee (School Administrative Income)";

    const items: any[] = [];
    if (isPhysicalInventory) {
      items.push({
        item_name: formItem.item_name,
        quantity: 1,
        total_price: FORM_PRICE,
      });
    } else {
      items.push({
        item_name: "Admission Application Form (Administrative)",
        quantity: 1,
        total_price: FORM_PRICE,
      });
    }

    const checkoutResult = await commitCashierCheckout({
      clientTransactionId,
      request: { kind: "FORM_PAYMENT", applicantId, shiftId, paymentMode },
      transaction: {
        applicant_id: applicantId,
        shift_id: shiftId,
        type: txnType,
        amount_paid: FORM_PRICE,
        payment_mode: paymentMode,
        notes,
        customer_name: customerName,
        target_class: targetClass,
      },
      items: isPhysicalInventory
        ? [
            {
              item_id: formItem.item_id,
              item_name: formItem.item_name,
              quantity: 1,
              unit_price: FORM_PRICE,
              total_price: FORM_PRICE,
            },
          ]
        : [],
      stockChanges: isPhysicalInventory
        ? [{ item_id: formItem.item_id, quantity: 1 }]
        : [],
      markApplicantEligible: applicantId,
      ledgerEntries: [
        {
          student_id: `applicant_${applicantId}`,
          entry_type: "debit",
          fee_type_name: isPhysicalInventory
            ? "Admission Form (Store Inventory)"
            : "Admission Form (Administrative Income)",
          amount: FORM_PRICE,
        },
        {
          student_id: `applicant_${applicantId}`,
          entry_type: "credit",
          fee_type_name: isPhysicalInventory
            ? "Admission Form (Store Inventory)"
            : "Admission Form (Administrative Income)",
          amount: FORM_PRICE,
          payment_mode: paymentMode,
        },
      ],
    });
    const transactionId = checkoutResult.transactionId;
    let responseItems = items;
    if (checkoutResult.duplicate) {
      isPhysicalInventory = String(
        checkoutResult.transaction.notes || "",
      ).includes("Physical Inventory");
      const { data: existingItems, error: existingItemsError } = await supabase
        .from("transaction_items")
        .select("item_name, quantity, total_price")
        .eq("transaction_id", transactionId);
      if (existingItemsError) throw existingItemsError;
      responseItems =
        existingItems && existingItems.length > 0
          ? existingItems
          : [
              {
                item_name: "Admission Application Form (Administrative)",
                quantity: 1,
                total_price: FORM_PRICE,
              },
            ];
    }

    return {
      success: true,
      transactionId,
      total: FORM_PRICE,
      items: responseItems,
      isPhysicalInventory,
    };
  },

  // Process a registration fee directly from the fee engine (no bundle record needed).
  // Amount + line-items are determined by the category_group fee engine at the UI layer.
  // Accepts optional bundleItems array for persisting actual textbook/uniform items.
  async processDirectRegistrationPayment(params: {
    applicantId: number;
    shiftId: number;
    paymentMode: "Cash" | "POS_Transfer";
    amount: number;
    grossTotalDue?: number;
    discountAmount?: number;
    discountReason?: string;
    minPartialFloor?: number;
    categoryGroup: string;
    studentStatus: string;
    coachingIncluded: boolean;
    customerName?: string;
    targetClass?: string;
    studentTags?: string[];
    balanceDue?: number;
    bundleId?: number;
    clientTransactionId?: string;
    bundleItems?: {
      item_id: number;
      item_name: string;
      quantity: number;
      selling_price: number;
      applicable_classes?: string[];
    }[];
  }) {
    const {
      applicantId,
      shiftId,
      paymentMode,
      amount,
      grossTotalDue: suppliedGrossTotalDue,
      discountAmount = 0,
      discountReason,
      minPartialFloor = 120_000,
      categoryGroup,
      studentStatus,
      coachingIncluded,
      customerName,
      targetClass,
      studentTags = [],
      balanceDue,
      bundleId,
      bundleItems,
      clientTransactionId = crypto.randomUUID(),
    } = params;

    const grossTotalDue = Number(
      suppliedGrossTotalDue ??
        amount + Number(balanceDue || 0) + discountAmount,
    );
    if (!Number.isFinite(grossTotalDue) || grossTotalDue < 0)
      throw new Error(
        "Registration total must be a valid non-negative amount.",
      );
    if (!Number.isFinite(discountAmount) || discountAmount < 0)
      throw new Error("Discount must be a valid non-negative amount.");
    if (discountAmount > grossTotalDue)
      throw new Error("Discount cannot exceed the registration total.");
    if (!Number.isFinite(amount) || amount < 0)
      throw new Error("Payment amount must be a valid non-negative amount.");
    if (!Number.isFinite(minPartialFloor) || minPartialFloor < 0)
      throw new Error("Minimum partial payment must be a valid amount.");
    const netTotalDue = Math.max(0, grossTotalDue - discountAmount);
    if (amount > netTotalDue + 0.01)
      throw new Error("Payment amount cannot exceed the discounted total.");
    if (amount < netTotalDue && amount < minPartialFloor)
      throw new Error(
        `Partial payment must be at least ₦${minPartialFloor.toLocaleString("en-NG")}`,
      );
    const finalBalanceDue = Math.max(0, netTotalDue - amount);
    if (balanceDue !== undefined) {
      if (!Number.isFinite(Number(balanceDue)) || Number(balanceDue) < 0)
        throw new Error("Registration balance must be a valid amount.");
      if (Math.abs(Number(balanceDue) - finalBalanceDue) > 0.01)
        throw new Error("Registration balance changed. Refresh and retry.");
    }

    const baseAmount = coachingIncluded ? amount - 10_000 : amount;
    const notes = `Registration Fee — ${categoryGroup} (${studentStatus})${coachingIncluded ? " + Coaching Add-on" : ""}`;

    // Build line items for receipt - include actual bundle items if provided
    const lineItems: {
      item_name: string;
      quantity: number;
      total_price: number;
    }[] = [];

    // If bundle items were passed (or can be looked up from active registration bundle),
    // persist all physical items in transaction_items with selling prices so they appear
    // in the student's store purchase history and drive the behind-the-scenes revenue split.
    let finalBundleItems = bundleItems;
    if (finalBundleItems === undefined) {
      try {
        const { data: matchedBundles } = await supabase
          .from("bundles")
          .select(
            "id, bundle_items(quantity, inventory(item_id, item_name, selling_price, applicable_classes))",
          )
          .eq("bundle_type", "registration")
          .eq("is_active", true);

        if (matchedBundles && matchedBundles.length > 0) {
          const b = matchedBundles[0];
          finalBundleItems = ((b as any).bundle_items || []).map((bi: any) => ({
            item_id: bi.inventory?.item_id || bi.item_id,
            item_name: bi.inventory?.item_name || "Bundle Item",
            quantity: bi.quantity,
            selling_price: Number(bi.inventory?.selling_price) || 0,
            applicable_classes: Array.isArray(bi.inventory?.applicable_classes)
              ? bi.inventory.applicable_classes
              : ["All"],
          }));
        }
      } catch (e) {
        console.warn("Could not lookup registration bundle items:", e);
      }
    }

    finalBundleItems = (finalBundleItems || []).filter((item) =>
      itemFitsClass(item, targetClass, studentTags),
    );

    let liveStock: Record<number, number> = {};
    let inStockBundleItems: NonNullable<typeof finalBundleItems> = [];
    let checkoutItems: Record<string, unknown>[] = [];
    let checkoutIssuances: Record<string, unknown>[] = [];
    if (finalBundleItems.length > 0) {
      liveStock = await inventoryAPI.getStockLevels(
        finalBundleItems.map((item) => item.item_id),
      );
      inStockBundleItems = finalBundleItems
        .map((item) => {
          const available = liveStock[item.item_id] ?? 0;
          return {
            ...item,
            quantity: Math.max(0, Math.min(item.quantity, available)),
          };
        })
        .filter((item) => item.quantity > 0);

      // Persist ALL physical bundle items into transaction_items with selling prices
      // This logs the physical items to the student's store purchase history and drives the revenue split
      checkoutItems = finalBundleItems.map((item) => ({
        item_id: item.item_id,
        item_name: item.item_name,
        quantity: item.quantity,
        unit_price: Number(item.selling_price) || 0,
        total_price:
          (Number(item.selling_price) || 0) * (Number(item.quantity) || 1),
      }));
      // Track ALL bundle items in student_book_issuances for fulfillment tracking.
      checkoutIssuances = finalBundleItems.map((item) => {
        const available = liveStock[item.item_id] ?? 0;
        const wasInStock = available > 0;
        return {
          applicant_id: applicantId,
          item_id: item.item_id,
          book_name: item.item_name,
          item_name: item.item_name,
          bundle_name: `Registration — ${categoryGroup} ${studentStatus}`,
          quantity: item.quantity,
          status: wasInStock ? "assigned" : "unassigned",
          stock_deducted: wasInStock,
        };
      });

      // Receipt shows in-stock items
      lineItems.push(
        ...inStockBundleItems.map((item) => ({
          item_name: item.item_name,
          quantity: item.quantity,
          total_price: item.selling_price * item.quantity,
        })),
      );
    }

    // Add summary line items
    lineItems.push({
      item_name: `Registration Package — ${categoryGroup} ${studentStatus}`,
      quantity: 1,
      total_price: baseAmount,
    });
    if (coachingIncluded) {
      lineItems.push({
        item_name: "Coaching Add-on",
        quantity: 1,
        total_price: 10_000,
      });
    }

    const ledgerStudentId = `applicant_${applicantId}`;
    const registrationLabel = `Registration — ${categoryGroup} ${studentStatus}`;
    const ledgerEntries: Record<string, unknown>[] =
      discountAmount > 0
        ? [
            {
              student_id: ledgerStudentId,
              entry_type: "debit",
              fee_type_name: registrationLabel,
              amount: grossTotalDue,
            },
            {
              student_id: ledgerStudentId,
              entry_type: "credit",
              fee_type_name: `${registrationLabel} Concession`,
              amount: discountAmount,
              payment_mode: paymentMode,
            },
            ...(amount > 0
              ? [
                  {
                    student_id: ledgerStudentId,
                    entry_type: "credit",
                    fee_type_name: registrationLabel,
                    amount,
                    payment_mode: paymentMode,
                  },
                ]
              : []),
          ]
        : [
            {
              student_id: ledgerStudentId,
              entry_type: "debit",
              fee_type_name: registrationLabel,
              amount,
            },
            {
              student_id: ledgerStudentId,
              entry_type: "credit",
              fee_type_name: registrationLabel,
              amount,
              payment_mode: paymentMode,
            },
          ];
    if (finalBalanceDue > 0 && discountAmount <= 0) {
      ledgerEntries.push({
        student_id: ledgerStudentId,
        entry_type: "debit",
        fee_type_name: `Registration Package Remaining Balance — ${categoryGroup} ${studentStatus}`,
        amount: finalBalanceDue,
      });
    } else if (finalBalanceDue > 0) {
      ledgerEntries.push(
        {
          student_id: ledgerStudentId,
          entry_type: "debit",
          fee_type_name: `Registration Package Remaining Balance — ${categoryGroup} ${studentStatus}`,
          amount: finalBalanceDue,
        },
        {
          student_id: ledgerStudentId,
          entry_type: "credit",
          fee_type_name: `Registration Package Remaining Balance Offset — ${categoryGroup} ${studentStatus}`,
          amount: finalBalanceDue,
        },
      );
    }

    const { transactionId } = await commitCashierCheckout({
      clientTransactionId,
      request: {
        kind: "DIRECT_REGISTRATION",
        applicantId,
        shiftId,
        paymentMode,
        amount,
        grossTotalDue,
        discountAmount,
        discountReason: discountReason?.trim() || null,
        categoryGroup,
        studentStatus,
        coachingIncluded,
        balanceDue: finalBalanceDue,
        bundleId: bundleId || null,
        bundleItems: finalBundleItems,
      },
      transaction: {
        applicant_id: applicantId,
        bundle_id: bundleId ?? null,
        shift_id: shiftId,
        type: "BUNDLE_PURCHASE",
        amount_paid: amount,
        discount_amount: discountAmount,
        original_bill_amount: grossTotalDue,
        discount_reason: discountReason?.trim() || null,
        payment_mode: paymentMode,
        notes,
        customer_name: customerName ?? null,
        target_class: targetClass ?? null,
        balance_due: finalBalanceDue,
      },
      items: checkoutItems,
      issuances: checkoutIssuances,
      stockChanges: inStockBundleItems.map(({ item_id, quantity }) => ({
        item_id,
        quantity,
      })),
      ledgerEntries,
      markApplicantEligible: applicantId,
    });

    return {
      success: true,
      transactionId,
      total: amount,
      items: lineItems,
    };
  },

  // Process school fees payment for a student with partial payment floor
  async processFeesPaymentWithFloor(params: {
    studentFeeId: number;
    amount: number;
    studentId: string;
    shiftId: number;
    paymentMode: "Cash" | "POS_Transfer";
    minPartialFloor: number;
    customerName?: string;
    targetClass?: string;
    clientTransactionId?: string;
  }) {
    const {
      studentFeeId,
      amount,
      studentId,
      shiftId,
      paymentMode,
      minPartialFloor,
      customerName,
      targetClass,
      clientTransactionId = crypto.randomUUID(),
    } = params;

    const { data: sf, error: feeError } = await supabase
      .from("student_fees")
      .select(
        "student_id, amount_due, amount_paid, fee_type_id, fee_types(name)",
      )
      .eq("id", studentFeeId)
      .eq("student_id", studentId)
      .single();
    if (feeError) throw feeError;
    if (!sf) throw new Error("Fee record not found");
    if (!Number.isFinite(amount) || amount <= 0)
      throw new Error("Payment amount must be greater than zero.");
    const balance = Number(sf.amount_due) - Number(sf.amount_paid);

    // Validate floor for partial payments
    if (amount < balance && amount < minPartialFloor) {
      throw new Error(
        `Partial payment must be at least ₦${minPartialFloor.toLocaleString("en-NG")}`,
      );
    }

    if (amount > balance + 0.01) {
      throw new Error(
        `Cannot pay ₦${amount.toLocaleString("en-NG")} — balance is only ₦${balance.toLocaleString("en-NG")}`,
      );
    }

    await studentFeeAPI.recordPayment(
      studentFeeId,
      amount,
      studentId,
      shiftId,
      paymentMode,
      customerName,
      targetClass,
      undefined,
      0,
      undefined,
      clientTransactionId,
    );

    return { success: true, newBalance: balance - amount };
  },
};

// ─── STUDENT BUNDLE BALANCE (Collect Fees) ────────────────────────────────────
// Merged into studentFeeAPI below (via Object.assign) so existing callers using
// studentFeeAPI.checkStudentBundlePayment / recordBundleBalancePayment keep working.
async function getBundleInstallmentTotals(
  studentId: string,
): Promise<Map<number, number>> {
  const { data, error } = await supabase
    .from("transactions")
    .select("amount_paid, notes, status")
    .eq("student_id", studentId)
    .ilike("notes", "%Bundle Installment Payment%Append-only%");
  if (error) throw error;

  const totals = new Map<number, number>();
  for (const installment of data || []) {
    if (String(installment.status || "").toUpperCase() === "VOIDED") continue;
    const parentId = Number(
      String(installment.notes || "").match(
        /Ref: Txn #(\d+); Append-only/,
      )?.[1],
    );
    if (!Number.isInteger(parentId)) continue;
    totals.set(
      parentId,
      (totals.get(parentId) || 0) + Number(installment.amount_paid || 0),
    );
  }
  return totals;
}

const studentBundleBalanceAPI = {
  // Check if a student has an active bundle payment for current term (to avoid double-billing).
  // Uses a dynamic SUM-based lookup: also checks via applicant linkage for recently enrolled students.
  async checkStudentBundlePayment(
    studentId: string,
    currentTerm?: string,
  ): Promise<{
    hasBundle: boolean;
    isFullPayment: boolean;
    balanceDue: number;
    transactionId?: number;
    bundleAmount: number;
    academicTerm?: string;
  }> {
    if (!studentId) {
      return {
        hasBundle: false,
        isFullPayment: false,
        balanceDue: 0,
        bundleAmount: 0,
      };
    }
    const txnSelect =
      "transaction_id, amount_paid, balance_due, type, notes, status, academic_term, timestamp, bundle_id, bundles(bundle_type)";

    // 1. Primary: fetch BUNDLE_PURCHASE transactions by student_id — includes both
    //    bundle-backed and direct registration payments (no bundle_id).
    const { data: directTxns } = await supabase
      .from("transactions")
      .select(txnSelect)
      .eq("student_id", studentId)
      .eq("type", "BUNDLE_PURCHASE")
      .order("timestamp", { ascending: false })
      .limit(20);

    // 2. Fallback via applicant linkage — catches students enrolled from applicants whose
    //    original transactions still carry applicant_id instead of student_id.
    let applicantTxns: any[] = [];
    const { data: applicantRow } = await supabase
      .from("applicants")
      .select("id")
      .eq("enrolled_student_id", studentId)
      .maybeSingle();
    if (applicantRow) {
      const { data: aTxns } = await supabase
        .from("transactions")
        .select(txnSelect)
        .eq("applicant_id", applicantRow.id)
        .eq("type", "BUNDLE_PURCHASE")
        .order("timestamp", { ascending: false })
        .limit(20);
      applicantTxns = aTxns || [];
    }

    // Merge and deduplicate by transaction_id
    const seen = new Set<number>();
    const allTxns = [...(directTxns || []), ...applicantTxns].filter(
      (t: any) => {
        if (seen.has(t.transaction_id)) return false;
        seen.add(t.transaction_id);
        return true;
      },
    );

    // Filter to registration-type bundles only (exclude acceptance fees, store purchases)
    const registrationTxns = allTxns.filter((t: any) => {
      if (
        String(t.status || "").toUpperCase() === "VOIDED" ||
        t.is_voided === true
      )
        return false;
      if (
        t?.bundles?.bundle_type === "registration" ||
        t?.bundles?.bundle_type === "returning_registration"
      )
        return true;
      // Direct registration payments have no bundle_id — detect by notes pattern
      if (!t.bundle_id && t.notes?.includes("Registration Fee")) return true;
      return false;
    });

    const installmentTotals = await getBundleInstallmentTotals(studentId);
    const balanceFor = (transaction: any) =>
      Math.max(
        0,
        Number(transaction.balance_due || 0) -
          (installmentTotals.get(transaction.transaction_id) || 0),
      );
    const relevantTxn = currentTerm
      ? registrationTxns.find(
          (t: any) => t.academic_term === currentTerm && balanceFor(t) > 0,
        ) ||
        registrationTxns.find((t: any) => balanceFor(t) > 0) ||
        registrationTxns.find((t: any) => t.academic_term === currentTerm)
      : registrationTxns.find((t: any) => balanceFor(t) > 0) ||
        registrationTxns[0];

    if (!relevantTxn) {
      return {
        hasBundle: false,
        isFullPayment: false,
        balanceDue: 0,
        bundleAmount: 0,
      };
    }
    const balanceDue = balanceFor(relevantTxn);
    const isFullPayment = balanceDue === 0;
    return {
      hasBundle: true,
      isFullPayment,
      balanceDue,
      transactionId: relevantTxn.transaction_id,
      bundleAmount:
        Number(relevantTxn.amount_paid || 0) +
        (installmentTotals.get(relevantTxn.transaction_id) || 0),
      academicTerm: relevantTxn.academic_term,
    };
  },
  // Record a partial payment towards an existing bundle balance
  async recordBundleBalancePayment(params: {
    transactionId: number;
    studentId: string;
    shiftId: number;
    amount: number;
    paymentMode: "Cash" | "POS_Transfer";
    customerName?: string;
    targetClass?: string;
    clientTransactionId?: string;
  }): Promise<{ success: boolean; newBalance: number }> {
    const {
      transactionId,
      studentId,
      shiftId,
      amount,
      paymentMode,
      customerName,
      targetClass,
      clientTransactionId = crypto.randomUUID(),
    } = params;
    // Get current transaction to check balance
    const { data: txn, error: txnError } = await supabase
      .from("transactions")
      .select(
        "student_id, status, balance_due, amount_paid, academic_term, fee_type_id, bundle_id, bundles(name)",
      )
      .eq("transaction_id", transactionId)
      .single();
    if (txnError || !txn) throw new Error("Transaction not found");
    if (txn.student_id !== studentId)
      throw new Error("This registration balance belongs to another student.");
    if (String(txn.status || "").toUpperCase() === "VOIDED")
      throw new Error("A voided registration charge cannot receive payment.");
    const { data: priorInstallments, error: priorInstallmentsError } =
      await supabase
        .from("transactions")
        .select("amount_paid, status")
        .eq("student_id", studentId)
        .ilike("notes", `%Ref: Txn #${transactionId}; Append-only%`);
    if (priorInstallmentsError) throw priorInstallmentsError;
    const priorPaid = (priorInstallments || []).reduce(
      (sum: number, installment: any) =>
        String(installment.status || "").toUpperCase() === "VOIDED"
          ? sum
          : sum + Number(installment.amount_paid || 0),
      0,
    );
    const currentBalance = Math.max(
      0,
      Number(txn.balance_due || 0) - priorPaid,
    );
    if (!Number.isFinite(amount) || amount <= 0)
      throw new Error("Payment amount must be greater than zero.");
    if (amount > currentBalance + 0.01) {
      throw new Error(
        `Cannot pay ₦${amount.toLocaleString("en-NG")} — balance is only ₦${currentBalance.toLocaleString("en-NG")}`,
      );
    }
    // Create a NEW installment transaction row — never overwrite the original
    const newBalance = Math.max(0, currentBalance - amount);

    const feeName = `Registration Package — ${(txn as any).bundles?.name || "Transition Fee"}`;
    const { data: outstandingEntries, error: outstandingError } = await supabase
      .from("ledger_entries")
      .select("id")
      .eq("transaction_id", transactionId)
      .eq("entry_type", "debit")
      .ilike("fee_type_name", "%Remaining Balance%");
    if (outstandingError) throw outstandingError;
    const [outstandingEntry, ...duplicateOutstandingEntries] =
      outstandingEntries || [];
    const ledgerUpdates = [
      ...(outstandingEntry
        ? [
            newBalance > 0
              ? { id: outstandingEntry.id, amount: newBalance }
              : { id: outstandingEntry.id, delete: true },
          ]
        : []),
      ...duplicateOutstandingEntries.map((entry: any) => ({
        id: entry.id,
        delete: true,
      })),
    ];
    const installmentCommit = await commitCashierCheckout({
      clientTransactionId,
      request: {
        kind: "BUNDLE_BALANCE_PAYMENT",
        transactionId,
        studentId,
        shiftId,
        amount,
        paymentMode,
      },
      transaction: {
        student_id: studentId,
        shift_id: shiftId,
        type: "FEES_CASH_COLLECTION",
        amount_paid: amount,
        payment_mode: paymentMode,
        fee_type_id: txn.fee_type_id || null,
        bundle_id: txn.bundle_id || null,
        academic_term: txn.academic_term,
        notes: `Bundle Installment Payment (Ref: Txn #${transactionId}; Append-only)`,
        customer_name: customerName || null,
        target_class: targetClass || null,
      },
      ledgerEntries: [
        {
          student_id: studentId,
          entry_type: "credit",
          fee_type_name: `${feeName} Payment`,
          amount,
          payment_mode: paymentMode,
          academic_term: txn.academic_term || null,
        },
      ],
      ledgerUpdates,
    });
    const installmentTransactionId = installmentCommit.transactionId;
    window.dispatchEvent(
      new CustomEvent("pos:transaction-updated", {
        detail: { transactionId: installmentTransactionId },
      }),
    );

    return {
      success: true,
      newBalance: installmentCommit.duplicate ? currentBalance : newBalance,
    };
  },
};

Object.assign(studentFeeAPI, studentBundleBalanceAPI);

// ─── EXPENSES ─────────────────────────────────────────────────────────────────
export const expenseAPI = {
  async getCategories() {
    const { data, error } = await supabase
      .from("expense_categories")
      .select("id, name")
      .order("name", { ascending: true });
    if (error) throw error;
    return data || [];
  },

  async createCategory(name: string) {
    const { data, error } = await supabase
      .from("expense_categories")
      .insert({ name: name.trim() })
      .select("id, name")
      .single();
    if (error) return { success: false, error: error.message };
    return { success: true, category: data };
  },

  async updateCategory(id: number, name: string, previousName: string) {
    const trimmedName = name.trim();
    const { data: duplicate, error: duplicateError } = await supabase
      .from("expense_categories")
      .select("id")
      .ilike("name", trimmedName)
      .neq("id", id)
      .maybeSingle();
    if (duplicateError)
      return { success: false, error: duplicateError.message };
    if (duplicate)
      return {
        success: false,
        error: "A category with this name already exists",
      };
    const { error: expenseError } = await supabase
      .from("expenses")
      .update({ category: trimmedName })
      .eq("category", previousName);
    if (expenseError) return { success: false, error: expenseError.message };
    const { error } = await supabase
      .from("expense_categories")
      .update({ name: trimmedName })
      .eq("id", id);
    if (error) return { success: false, error: error.message };
    return { success: true };
  },

  async deleteCategory(id: number) {
    const { error } = await supabase
      .from("expense_categories")
      .delete()
      .eq("id", id);
    if (error) return { success: false, error: error.message };
    return { success: true };
  },

  // Add a new expense record
  async addExpense(params: {
    shiftId?: number;
    category: string;
    amount: number;
    paymentMode: "Cash Drawer" | "Bank Transfer";
    description?: string;
    createdBy?: number;
  }) {
    const { shiftId, category, amount, paymentMode, description, createdBy } =
      params;
    const { data, error } = await supabase
      .from("expenses")
      .insert({
        shift_id: shiftId || null,
        category,
        amount,
        payment_mode: paymentMode,
        description: description || null,
        created_by: createdBy || null,
      })
      .select("id")
      .single();
    if (error) return { success: false, error: error.message };
    return { success: true, id: (data as any).id };
  },

  // Get all expenses for a specific shift
  async getExpensesByShift(shiftId: number) {
    const { data, error } = await supabase
      .from("expenses")
      .select("*")
      .eq("shift_id", shiftId)
      .order("created_at", { ascending: false });
    if (error) throw error;
    return (data || []).map((e: any) => ({
      ...e,
      payment_mode: e.payment_mode,
    }));
  },

  // Get total cash expenses for a shift (for expected cash calculation)
  async getCashExpensesByShift(shiftId: number) {
    const { data, error } = await supabase
      .from("expenses")
      .select("amount")
      .eq("shift_id", shiftId)
      .eq("payment_mode", "Cash Drawer");
    if (error) throw error;
    return (data || []).reduce(
      (sum: number, e: any) => sum + Number(e.amount),
      0,
    );
  },

  // Get expense summary grouped by category for a date range
  async getExpensesSummary(startDate?: string, endDate?: string) {
    let query = supabase
      .from("expenses")
      .select("category, amount, payment_mode, created_at");
    if (startDate) query = query.gte("created_at", startDate);
    if (endDate) query = query.lte("created_at", endDate);
    const { data, error } = await query;
    if (error) throw error;

    const grouped: Record<
      string,
      { total: number; count: number; cashTotal: number; bankTotal: number }
    > = {};
    for (const e of data || []) {
      const cat = e.category;
      if (!grouped[cat]) {
        grouped[cat] = { total: 0, count: 0, cashTotal: 0, bankTotal: 0 };
      }
      grouped[cat].total += Number(e.amount);
      grouped[cat].count += 1;
      if (e.payment_mode === "Cash Drawer") {
        grouped[cat].cashTotal += Number(e.amount);
      } else {
        grouped[cat].bankTotal += Number(e.amount);
      }
    }
    return Object.entries(grouped).map(([category, vals]) => ({
      category,
      ...vals,
    }));
  },

  // Get term expenses summary for dashboard analytics
  async getTermExpensesSummary() {
    // Get expenses for the current academic term (last 3 months typically)
    const { data, error } = await supabase
      .from("expenses")
      .select("category, amount, payment_mode, created_at")
      .order("created_at", { ascending: false });
    if (error) throw error;

    const byCategory: Record<string, number> = {};
    let totalCash = 0;
    let totalBank = 0;
    let grandTotal = 0;

    for (const e of data || []) {
      const cat = e.category;
      const amt = Number(e.amount);
      byCategory[cat] = (byCategory[cat] || 0) + amt;
      grandTotal += amt;
      if (e.payment_mode === "Cash Drawer") {
        totalCash += amt;
      } else {
        totalBank += amt;
      }
    }

    return {
      byCategory: Object.entries(byCategory).map(([category, total]) => ({
        category,
        total,
      })),
      totalCash,
      totalBank,
      grandTotal,
      count: (data || []).length,
    };
  },

  // Delete an expense record
  async deleteExpense(id: number) {
    const { error } = await supabase.from("expenses").delete().eq("id", id);
    if (error) return { success: false, error: error.message };
    return { success: true };
  },

  async updateExpense(
    id: number,
    expense: {
      category: string;
      amount: number;
      paymentMode: "Cash Drawer" | "Bank Transfer";
      description?: string;
      date: string;
    },
  ) {
    const { error } = await supabase
      .from("expenses")
      .update({
        category: expense.category,
        amount: expense.amount,
        payment_mode: expense.paymentMode,
        description: expense.description || null,
        created_at: new Date(`${expense.date}T12:00:00`).toISOString(),
      })
      .eq("id", id);
    if (error) return { success: false, error: error.message };
    return { success: true };
  },

  // Get all expenses for transaction history (with filters)
  async getExpensesForHistory(params: {
    startDate?: string;
    endDate?: string;
    category?: string;
    paymentMode?: string;
  }) {
    let query = supabase
      .from("expenses")
      .select("*")
      .order("created_at", { ascending: false });

    if (params.startDate) query = query.gte("created_at", params.startDate);
    if (params.endDate) query = query.lte("created_at", params.endDate);
    if (params.category) query = query.eq("category", params.category);
    if (params.paymentMode)
      query = query.eq("payment_mode", params.paymentMode);

    const { data, error } = await query;
    if (error) throw error;
    return (data || []).map((e: any) => ({
      expense_id: e.id,
      transaction_id: `EXP-${e.id}`,
      type: "EXPENSE",
      category: e.category,
      amount_paid: Number(e.amount),
      payment_mode: e.payment_mode,
      timestamp: e.created_at,
      description: e.description,
      shift_id: e.shift_id,
    }));
  },
};

// ─── Pending Book Issuances (Out-of-Stock Fulfillment) ────────────────────────
async function enrichIssuanceRows(rawRows: any[]): Promise<any[]> {
  if (!rawRows || !rawRows.length) return [];

  // 1. Gather IDs that need manual lookup if direct relation join failed
  const missingStudentIds = Array.from(
    new Set(
      rawRows
        .filter((r) => r.student_id && !r.students?.name)
        .map((r) => r.student_id),
    ),
  );
  const missingApplicantIds = Array.from(
    new Set(
      rawRows
        .filter((r) => r.applicant_id && !r.applicants?.first_name)
        .map((r) => Number(r.applicant_id))
        .filter((id) => !isNaN(id) && id > 0),
    ),
  );
  const itemIds = Array.from(
    new Set(rawRows.map((r) => r.item_id).filter(Boolean)),
  );
  const txnIds = Array.from(
    new Set(
      rawRows
        .map((r) => r.transaction_id)
        .filter((id) => id !== null && id !== undefined),
    ),
  );

  // 2. Perform parallel batch secondary lookups
  const [studentRes, applicantRes, invRes, txnRes] = await Promise.all([
    missingStudentIds.length
      ? supabase
          .from("students")
          .select("student_id, name, student_class, department_stream")
          .in("student_id", missingStudentIds)
      : Promise.resolve({ data: [] }),
    missingApplicantIds.length
      ? supabase
          .from("applicants")
          .select(
            "id, first_name, last_name, proposed_class, department_stream",
          )
          .in("id", missingApplicantIds)
      : Promise.resolve({ data: [] }),
    itemIds.length
      ? supabase
          .from("inventory")
          .select("item_id, item_name, stock_quantity")
          .in("item_id", itemIds)
      : Promise.resolve({ data: [] }),
    txnIds.length
      ? supabase
          .from("transactions")
          .select("transaction_id, status")
          .in("transaction_id", txnIds)
      : Promise.resolve({ data: [] }),
  ]);

  const studentMap = new Map(
    (studentRes.data || []).map((s: any) => [s.student_id, s]),
  );
  const applicantMap = new Map(
    (applicantRes.data || []).map((a: any) => [a.id, a]),
  );
  const invMap = new Map((invRes.data || []).map((i: any) => [i.item_id, i]));
  const txnMap = new Map(
    (txnRes.data || []).map((t: any) => [t.transaction_id, t]),
  );

  // 3. Map values onto each row with void safeguard detection
  return rawRows.map((row: any) => {
    let studentName = "—";
    let studentClass = "";
    let departmentStream = "";

    if (row.students && row.students.name) {
      studentName = row.students.name;
      studentClass = row.students.student_class || "";
      departmentStream = row.students.department_stream || "";
    } else if (
      row.applicants &&
      (row.applicants.first_name || row.applicants.last_name)
    ) {
      studentName =
        `${row.applicants.first_name || ""} ${row.applicants.last_name || ""}`.trim();
      studentClass = row.applicants.proposed_class || "New Admission";
      departmentStream = row.applicants.department_stream || "";
    } else if (row.student_id && studentMap.has(row.student_id)) {
      const s = studentMap.get(row.student_id);
      studentName = s.name;
      studentClass = s.student_class || "";
      departmentStream = s.department_stream || "";
    } else if (row.applicant_id && applicantMap.has(Number(row.applicant_id))) {
      const a = applicantMap.get(Number(row.applicant_id));
      studentName = `${a.first_name || ""} ${a.last_name || ""}`.trim();
      studentClass = a.proposed_class || "New Admission";
      departmentStream = a.department_stream || "";
    }

    const invItem = row.item_id ? invMap.get(row.item_id) : null;
    const itemName =
      row.item_name || invItem?.item_name || row.book_name || "Store Item";
    const stockQty = invItem
      ? Number(invItem.stock_quantity) || 0
      : (row.stock_quantity ?? 0);

    const txn = row.transaction_id ? txnMap.get(row.transaction_id) : null;
    const isTxnVoided = txn?.status === "VOIDED" || txn?.status === "voided";
    const isVoided =
      row.status === "voided" || row.is_voided === true || isTxnVoided;

    return {
      ...row,
      item_name: itemName,
      student_name: studentName,
      student_class: studentClass,
      department_stream: departmentStream,
      stock_quantity: stockQty,
      is_voided: isVoided,
      transaction_status: txn?.status || (isVoided ? "VOIDED" : "ACTIVE"),
    };
  });
}

export const issuanceAPI = {
  async getPendingByStudent(studentId: string) {
    try {
      const { data, error } = await supabase
        .from("student_book_issuances")
        .select("*")
        .eq("student_id", studentId)
        .in("status", ["unassigned", "pending"])
        .order("created_at", { ascending: false });
      if (error) throw error;
      const enriched = await enrichIssuanceRows(data || []);
      return enriched.filter(
        (row: any) => !row.is_voided && row.status !== "voided",
      );
    } catch (e) {
      console.error("getPendingByStudent error:", e);
      return [];
    }
  },

  async getPendingByApplicant(applicantId: number) {
    try {
      const { data, error } = await supabase
        .from("student_book_issuances")
        .select("*")
        .eq("applicant_id", applicantId)
        .in("status", ["unassigned", "pending"])
        .order("created_at", { ascending: false });
      if (error) throw error;
      const enriched = await enrichIssuanceRows(data || []);
      return enriched.filter(
        (row: any) => !row.is_voided && row.status !== "voided",
      );
    } catch (e) {
      console.error("getPendingByApplicant error:", e);
      return [];
    }
  },

  async getAllPending() {
    let rawData: any[] = [];
    try {
      const { data, error } = await supabase
        .from("student_book_issuances")
        .select(
          "*, students(name, student_class, department_stream), applicants(first_name, last_name, proposed_class, department_stream)",
        )
        .in("status", ["unassigned", "pending"])
        .order("created_at", { ascending: false });
      if (error) throw error;
      rawData = data || [];
    } catch (joinErr) {
      // Fallback without joins
      try {
        const { data, error } = await supabase
          .from("student_book_issuances")
          .select("*")
          .in("status", ["unassigned", "pending"])
          .order("created_at", { ascending: false });
        if (error) throw error;
        rawData = data || [];
      } catch (err) {
        console.error("getAllPending fallback error:", err);
        return [];
      }
    }
    const enriched = await enrichIssuanceRows(rawData);
    return enriched.filter(
      (row: any) => !row.is_voided && row.status !== "voided",
    );
  },

  async fulfill(issuanceId: number, assignedBy: number) {
    const { data: issuance, error: fetchErr } = await supabase
      .from("student_book_issuances")
      .select("*")
      .eq("id", issuanceId)
      .single();
    if (fetchErr) return { success: false, error: fetchErr.message };
    if (!issuance) return { success: false, error: "Issuance not found" };

    // Storekeeper Fulfillment Safeguard: Reject fulfillment if issuance or transaction was voided
    if (issuance.status === "voided" || issuance.is_voided) {
      return {
        success: false,
        error: "Cannot fulfill item: Transaction has been voided.",
      };
    }
    if (issuance.transaction_id) {
      const { data: txn } = await supabase
        .from("transactions")
        .select("status")
        .eq("transaction_id", issuance.transaction_id)
        .maybeSingle();
      if (txn && (txn.status === "VOIDED" || txn.status === "voided")) {
        return {
          success: false,
          error: "Cannot fulfill item: Associated transaction has been voided.",
        };
      }
    }

    // Only decrement inventory if stock was NOT already deducted at payment time
    if (issuance.item_id && !issuance.stock_deducted) {
      try {
        await inventoryAPI.changeStock(
          issuance.item_id,
          -Number(issuance.quantity || 1),
          "SALE",
          `Fulfillment for issuance #${issuanceId}`,
        );
      } catch (error) {
        return {
          success: false,
          error: (error as Error).message,
        };
      }
    }

    const { error: updateErr } = await supabase
      .from("student_book_issuances")
      .update({
        status: "assigned",
        assigned_at: new Date().toISOString(),
        assigned_by: assignedBy,
        stock_deducted: true,
      })
      .eq("id", issuanceId);
    if (updateErr) return { success: false, error: updateErr.message };
    return { success: true };
  },

  async getAll() {
    let rawData: any[] = [];
    try {
      const { data, error } = await supabase
        .from("student_book_issuances")
        .select(
          "*, students(name, student_class, department_stream), applicants(first_name, last_name, proposed_class, department_stream)",
        )
        .order("created_at", { ascending: false });
      if (error) throw error;
      rawData = data || [];
    } catch (joinErr) {
      // Fallback without joins
      try {
        const { data, error } = await supabase
          .from("student_book_issuances")
          .select("*")
          .order("created_at", { ascending: false });
        if (error) throw error;
        rawData = data || [];
      } catch (err) {
        console.error("getAll fallback error:", err);
        return [];
      }
    }
    return await enrichIssuanceRows(rawData);
  },
};

// ─── Ledger (Double-Entry Accounting) ─────────────────────────────────────────
export const ledgerAPI = {
  async syncStudentFeeBalances(studentId: string) {
    const settings = await settingsAPI.get();
    const activeSession = settings.academic_session || "2026/2027";
    const activeTerm = settings.current_term || "First Term";
    const { data: fees, error: feesError } = await supabase
      .from("student_fees")
      .select(
        "amount_due, amount_paid, fee_types(name, term, academic_session)",
      )
      .eq("student_id", studentId);
    if (feesError) throw feesError;

    const { data: existingEntries, error: entriesError } = await supabase
      .from("ledger_entries")
      .select("id, fee_type_name")
      .eq("student_id", studentId)
      .eq("entry_type", "debit")
      .is("transaction_id", null);
    if (entriesError) throw entriesError;

    const managedEntries = (existingEntries || []).filter((entry: any) =>
      /^(Class Fee — |Arrears B\/F — )/.test(String(entry.fee_type_name || "")),
    );
    if (managedEntries.length > 0) {
      const { error } = await supabase
        .from("ledger_entries")
        .delete()
        .in(
          "id",
          managedEntries.map((entry: any) => entry.id),
        );
      if (error) throw error;
    }

    const rows = (fees || [])
      .map((fee: any) => {
        const feeType = fee.fee_types;
        const amount = Math.max(
          0,
          Number(fee.amount_due || 0) - Number(fee.amount_paid || 0),
        );
        if (!feeType?.name || amount <= 0) return null;
        const isPreviousTerm =
          (feeType.academic_session &&
            feeType.academic_session !== activeSession) ||
          (feeType.term && feeType.term !== activeTerm);
        const period = [feeType.academic_session, feeType.term]
          .filter(Boolean)
          .join(" · ");
        return {
          student_id: studentId,
          entry_type: "debit",
          fee_type_name: isPreviousTerm
            ? `Arrears B/F — ${feeType.name}${period ? ` (${period})` : ""}`
            : `Class Fee — ${feeType.name} Remaining Balance`,
          amount,
          academic_term: feeType.term || null,
        };
      })
      .filter(Boolean);
    if (rows.length > 0) {
      const { error } = await supabase.from("ledger_entries").insert(rows);
      if (error) throw error;
    }
    return { success: true };
  },

  async recordFeeAdjustments(
    studentIds: string[],
    feeTypeName: string,
    amount: number,
    entryType: "debit" | "credit",
  ) {
    if (studentIds.length === 0 || amount <= 0) return { success: true };
    const { error } = await supabase.from("ledger_entries").insert(
      studentIds.map((studentId) => ({
        student_id: studentId,
        entry_type: entryType,
        fee_type_name: feeTypeName,
        amount,
      })),
    );
    if (error) throw error;
    return { success: true };
  },

  async recordDoubleEntry(params: {
    studentId: string;
    transactionId: number;
    feeTypeName: string;
    amount: number;
    paymentMode?: string;
    cashierName?: string;
    academicTerm?: string;
  }) {
    const {
      studentId,
      transactionId,
      feeTypeName,
      amount,
      paymentMode,
      cashierName,
      academicTerm,
    } = params;
    const rows = [
      {
        student_id: studentId,
        transaction_id: transactionId,
        entry_type: "debit" as const,
        fee_type_name: feeTypeName,
        amount,
        academic_term: academicTerm || null,
      },
      {
        student_id: studentId,
        transaction_id: transactionId,
        entry_type: "credit" as const,
        fee_type_name: feeTypeName,
        amount,
        payment_mode: paymentMode || null,
        cashier_name: cashierName || null,
        academic_term: academicTerm || null,
      },
    ];
    const { error } = await supabase.from("ledger_entries").insert(rows);
    if (error) throw error;
    return { success: true };
  },

  async transferApplicantEntries(applicantId: number, studentId: string) {
    const legacyStudentId = `applicant_${applicantId}`;
    const { data: transactions, error: transactionsError } = await supabase
      .from("transactions")
      .select(
        "transaction_id, type, amount_paid, balance_due, bundle_id, fee_type_id, target_class, payment_mode, status, academic_term, bundles(name, bundle_type), fee_types(name)",
      )
      .eq("applicant_id", applicantId);
    if (transactionsError) throw transactionsError;

    const validTransactions = (transactions || []).filter(
      (transaction: any) => transaction.status !== "VOIDED",
    );
    const transactionIds = validTransactions.map((t: any) => t.transaction_id);

    const { error: reassignmentError } = await supabase
      .from("ledger_entries")
      .update({ student_id: studentId })
      .eq("student_id", legacyStudentId);
    if (reassignmentError) throw reassignmentError;
    if (transactionIds.length === 0) return { success: true };

    const [itemResult, paymentResult] = await Promise.all([
      supabase
        .from("transaction_items")
        .select("transaction_id, item_name, quantity, unit_price, total_price")
        .in("transaction_id", transactionIds),
      supabase
        .from("applicant_payments")
        .select("bundle_id, fee_type_id, amount_due, amount_paid")
        .eq("applicant_id", applicantId),
    ]);
    if (itemResult.error) throw itemResult.error;
    if (paymentResult.error) throw paymentResult.error;

    const itemsByTransaction = new Map<number, any[]>();
    for (const item of itemResult.data || []) {
      const items = itemsByTransaction.get(item.transaction_id) || [];
      items.push(item);
      itemsByTransaction.set(item.transaction_id, items);
    }

    const paymentTotals = new Map<
      string,
      { amountDue: number; amountPaid: number }
    >();
    const packageKeyFor = (transaction: any) =>
      transaction.bundle_id != null
        ? `bundle:${transaction.bundle_id}`
        : transaction.fee_type_id != null
          ? `fee:${transaction.fee_type_id}`
          : `type:${transaction.type}:${transaction.target_class || "registration"}`;
    for (const payment of paymentResult.data || []) {
      const key =
        payment.bundle_id != null
          ? `bundle:${payment.bundle_id}`
          : payment.fee_type_id != null
            ? `fee:${payment.fee_type_id}`
            : null;
      if (!key) continue;
      const totals = paymentTotals.get(key) || { amountDue: 0, amountPaid: 0 };
      totals.amountDue += Number(payment.amount_due || 0);
      totals.amountPaid += Number(payment.amount_paid || 0);
      paymentTotals.set(key, totals);
    }

    const latestPackageTransactions = new Map<string, any>();
    for (const transaction of validTransactions as any[]) {
      if (
        transaction.type !== "BUNDLE_PURCHASE" &&
        transaction.type !== "REGISTRATION_PAYMENT" &&
        transaction.type !== "ACCEPTANCE_FEE" &&
        transaction.fee_type_id == null
      )
        continue;
      const packageKey = packageKeyFor(transaction);
      const previous = latestPackageTransactions.get(packageKey);
      if (
        !previous ||
        Number(transaction.transaction_id) > Number(previous.transaction_id)
      ) {
        latestPackageTransactions.set(packageKey, transaction);
      }
    }

    const ledgerRows: any[] = [];
    for (const transaction of validTransactions as any[]) {
      const transactionId = transaction.transaction_id;
      const packageName =
        transaction.bundles?.name ||
        transaction.fee_types?.name ||
        (transaction.type === "FORM_FEE" ? "Form Fee" : "Transition Fee");
      const feeTypeName =
        transaction.type === "FORM_FEE"
          ? "Form Fee"
          : transaction.type === "ACCEPTANCE_FEE"
            ? packageName
            : transaction.type === "BUNDLE_PURCHASE" ||
                transaction.type === "REGISTRATION_PAYMENT"
              ? `Registration Package — ${packageName}`
              : transaction.fee_type_id != null
                ? packageName
                : transaction.type === "STORE_PURCHASE"
                  ? "Store Purchase"
                  : `Admissions Payment - ${transaction.type || "Other"}`;
      const isPackageTransaction =
        transaction.type === "BUNDLE_PURCHASE" ||
        transaction.type === "REGISTRATION_PAYMENT" ||
        transaction.type === "ACCEPTANCE_FEE";
      const amount = Number(transaction.amount_paid || 0);
      const itemLines = itemsByTransaction.get(transactionId) || [];
      const lines = itemLines.length
        ? itemLines.map((item: any) => ({
            name: `${packageName} — ${item.item_name || "Bundle Item"}`,
            weight:
              Number(item.total_price) ||
              Number(item.unit_price || 0) * Number(item.quantity || 1),
          }))
        : [{ name: feeTypeName, weight: 1 }];
      const allocate = (amountToAllocate: number) => {
        const totalCents = Math.max(0, Math.round(amountToAllocate * 100));
        const totalWeight = lines.reduce(
          (sum: number, line: any) => sum + Math.max(0, line.weight),
          0,
        );
        let allocatedCents = 0;
        return lines.map((line: any, index: number) => {
          const cents =
            index === lines.length - 1
              ? totalCents - allocatedCents
              : Math.floor(
                  totalCents *
                    (totalWeight > 0
                      ? Math.max(0, line.weight) / totalWeight
                      : 1 / lines.length),
                );
          allocatedCents += cents;
          return { ...line, amount: cents / 100 };
        });
      };

      if (amount > 0) {
        for (const line of allocate(amount)) {
          if (line.amount <= 0) continue;
          ledgerRows.push(
            {
              student_id: studentId,
              transaction_id: transactionId,
              entry_type: "debit",
              fee_type_name: line.name,
              amount: line.amount,
              academic_term: transaction.academic_term || null,
            },
            {
              student_id: studentId,
              transaction_id: transactionId,
              entry_type: "credit",
              fee_type_name: line.name,
              amount: line.amount,
              payment_mode: transaction.payment_mode || null,
              academic_term: transaction.academic_term || null,
            },
          );
        }
      }

      if (
        isPackageTransaction ||
        (transaction.fee_type_id != null &&
          latestPackageTransactions.get(packageKeyFor(transaction))
            ?.transaction_id === transactionId)
      ) {
        const packageKey = packageKeyFor(transaction);
        const paymentTotal = paymentTotals.get(packageKey);
        const isLatest =
          latestPackageTransactions.get(packageKey)?.transaction_id ===
          transactionId;
        const remainingBalance =
          isLatest && paymentTotal
            ? Math.max(0, paymentTotal.amountDue - paymentTotal.amountPaid)
            : isLatest
              ? Math.max(0, Number(transaction.balance_due || 0))
              : 0;
        if (remainingBalance > 0) {
          for (const line of allocate(remainingBalance)) {
            if (line.amount <= 0) continue;
            ledgerRows.push({
              student_id: studentId,
              transaction_id: transactionId,
              entry_type: "debit",
              fee_type_name: `${line.name} Remaining Balance`,
              amount: line.amount,
              academic_term: transaction.academic_term || null,
            });
          }
        }
      }
    }

    const { error: deleteEntriesError } = await supabase
      .from("ledger_entries")
      .delete()
      .in("transaction_id", transactionIds);
    if (deleteEntriesError) throw deleteEntriesError;
    if (ledgerRows.length > 0) {
      const { error: insertEntriesError } = await supabase
        .from("ledger_entries")
        .insert(ledgerRows);
      if (insertEntriesError) throw insertEntriesError;
    }

    const [
      { data: studentFees, error: studentFeesError },
      { data: balances, error: balancesError },
    ] = await Promise.all([
      supabase
        .from("student_fees")
        .select("amount_due, amount_paid")
        .eq("student_id", studentId),
      supabase
        .from("ledger_entries")
        .select("fee_type_name, amount")
        .eq("student_id", studentId)
        .eq("entry_type", "debit")
        .or(
          "fee_type_name.ilike.%Remaining Balance%,fee_type_name.ilike.%Outstanding Balance Forward%",
        ),
    ]);
    if (studentFeesError) throw studentFeesError;
    if (balancesError) throw balancesError;
    const studentBalance = (studentFees || []).reduce(
      (sum: number, fee: any) =>
        sum + Math.max(0, Number(fee.amount_due) - Number(fee.amount_paid)),
      0,
    );
    const openingBalance = (balances || []).reduce(
      (sum: number, entry: any) =>
        String(entry.fee_type_name || "").startsWith("Class Fee — ")
          ? sum
          : sum + Number(entry.amount || 0),
      0,
    );
    const { error: studentUpdateError } = await supabase
      .from("students")
      .update({
        current_fees_owed: studentBalance + openingBalance,
        updated_at: new Date().toISOString(),
      })
      .eq("student_id", studentId);
    if (studentUpdateError) throw studentUpdateError;

    return { success: true };
  },

  async getStatement(studentId: string) {
    const { data, error } = await supabase
      .from("ledger_entries")
      .select("*")
      .eq("student_id", studentId)
      .order("created_at", { ascending: false });
    if (error) throw error;

    const { data: txns, error: txnErr } = await supabase
      .from("transactions")
      .select(
        "transaction_id, amount_paid, balance_due, payment_mode, timestamp, type, status, notes, academic_term, bundle_id, fee_types(name), bundles(name, bundle_type)",
      )
      .eq("student_id", studentId)
      .neq("status", "VOIDED")
      .order("timestamp", { ascending: false });
    if (txnErr) return data || [];

    const { data: applicant } = await supabase
      .from("applicants")
      .select("id")
      .eq("enrolled_student_id", studentId)
      .maybeSingle();
    let applicantTransactions: any[] = [];
    if (applicant) {
      const { data: linkedTransactions } = await supabase
        .from("transactions")
        .select(
          "transaction_id, amount_paid, balance_due, payment_mode, timestamp, type, status, notes, academic_term, bundle_id, fee_types(name), bundles(name, bundle_type)",
        )
        .eq("applicant_id", applicant.id)
        .neq("status", "VOIDED")
        .order("timestamp", { ascending: false });
      applicantTransactions = linkedTransactions || [];
    }

    const transactionsById = new Map<number, any>();
    for (const transaction of [...(txns || []), ...applicantTransactions])
      transactionsById.set(transaction.transaction_id, transaction);

    const installmentTotals = await getBundleInstallmentTotals(studentId);

    const entries = [...(data || [])];
    for (const transaction of transactionsById.values()) {
      const transactionEntries = entries.filter(
        (entry: any) => entry.transaction_id === transaction.transaction_id,
      );
      const feeName =
        transaction.fee_types?.name ||
        (transaction.type === "FORM_FEE"
          ? "Form Fee"
          : transaction.type === "ACCEPTANCE_FEE"
            ? "Acceptance Fee"
            : transaction.type === "STORE_PURCHASE"
              ? "Store Purchase"
              : transaction.type === "BUNDLE_PURCHASE" ||
                  transaction.type === "REGISTRATION_PAYMENT"
                ? `Registration Package — ${transaction.bundles?.name || "Transition Fee"}`
                : `Admissions Payment - ${transaction.type || "Other"}`);
      const hasEntry = (entryType: string) =>
        transactionEntries.some((entry: any) => entry.entry_type === entryType);
      const amountPaid = Number(transaction.amount_paid || 0);
      const rowBase = {
        student_id: studentId,
        transaction_id: transaction.transaction_id,
        academic_term: transaction.academic_term || null,
        created_at: transaction.timestamp,
        cashier_name: null,
      };
      const isBundleInstallment =
        transaction.type === "FEES_CASH_COLLECTION" &&
        String(transaction.notes || "").includes("Bundle Installment Payment");
      if (amountPaid > 0 && !hasEntry("debit") && !isBundleInstallment) {
        entries.push({
          ...rowBase,
          id: `${transaction.transaction_id}-d`,
          entry_type: "debit",
          fee_type_name: feeName,
          amount: amountPaid,
          payment_mode: null,
        } as any);
      }
      if (amountPaid > 0 && !hasEntry("credit")) {
        entries.push({
          ...rowBase,
          id: `${transaction.transaction_id}-c`,
          entry_type: "credit",
          fee_type_name: feeName,
          amount: amountPaid,
          payment_mode: transaction.payment_mode,
        } as any);
      }
      const installmentPaid =
        installmentTotals.get(transaction.transaction_id) || 0;
      const balanceDue = Math.max(
        0,
        Number(transaction.balance_due || 0) - installmentPaid,
      );
      if (installmentPaid > 0 && balanceDue === 0) {
        for (let index = entries.length - 1; index >= 0; index--) {
          const entry = entries[index];
          if (
            entry.transaction_id === transaction.transaction_id &&
            entry.entry_type === "debit" &&
            /remaining balance|outstanding balance forward/i.test(
              entry.fee_type_name || "",
            )
          ) {
            entries.splice(index, 1);
          }
        }
      }
      const hasBalanceEntry = transactionEntries.some(
        (entry: any) =>
          entry.entry_type === "debit" &&
          /remaining balance|outstanding balance forward/i.test(
            entry.fee_type_name || "",
          ),
      );
      if (balanceDue > 0 && !hasBalanceEntry) {
        entries.push({
          ...rowBase,
          id: `${transaction.transaction_id}-balance`,
          entry_type: "debit",
          fee_type_name: `${feeName} Remaining Balance`,
          amount: balanceDue,
          payment_mode: null,
        } as any);
      }
    }
    return entries.sort(
      (a: any, b: any) =>
        new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
    );
  },

  async getAllStudentSummaries() {
    const pageSize = 1000;
    const students: any[] = [];
    for (let from = 0; ; from += pageSize) {
      const { data, error } = await supabase
        .from("students")
        .select("student_id, name, student_class")
        .order("name")
        .order("student_id")
        .range(from, from + pageSize - 1);
      if (error) throw error;
      students.push(...(data || []));
      if (!data || data.length < pageSize) break;
    }
    if (students.length === 0) return [];

    const studentIds = students.map((s: any) => s.student_id);
    const entries: any[] = [];
    for (let from = 0; ; from += pageSize) {
      const { data, error } = await supabase
        .from("ledger_entries")
        .select("id, student_id, entry_type, amount")
        .in("student_id", studentIds)
        .order("id")
        .range(from, from + pageSize - 1);
      if (error) throw error;
      entries.push(...(data || []));
      if (!data || data.length < pageSize) break;
    }

    const summaryMap = new Map<
      string,
      { totalBilled: number; totalPaid: number }
    >();
    for (const e of entries || []) {
      const s = summaryMap.get(e.student_id) || {
        totalBilled: 0,
        totalPaid: 0,
      };
      if (e.entry_type === "debit") s.totalBilled += Number(e.amount);
      else s.totalPaid += Number(e.amount);
      summaryMap.set(e.student_id, s);
    }

    return students.map((s: any) => {
      const sum = summaryMap.get(s.student_id) || {
        totalBilled: 0,
        totalPaid: 0,
      };
      return {
        ...s,
        total_billed: sum.totalBilled,
        total_paid: sum.totalPaid,
        balance_due: sum.totalBilled - sum.totalPaid,
      };
    });
  },

  async reverseForTransaction(transactionId: number) {
    const { error } = await supabase
      .from("ledger_entries")
      .delete()
      .eq("transaction_id", transactionId);
    if (error) throw error;
    return { success: true };
  },
};
