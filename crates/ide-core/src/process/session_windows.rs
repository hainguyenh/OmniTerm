//! Use only documented Win32 APIs. Job membership is fixed by our own launch;
//! enumerate the threads of those members, not processes with a matching name.
use super::super::Job;
use std::collections::{HashMap, HashSet};
use std::io;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use windows_sys::Win32::Foundation::{ERROR_NO_MORE_FILES, INVALID_HANDLE_VALUE, WAIT_OBJECT_0};
use windows_sys::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, TH32CS_SNAPTHREAD, THREADENTRY32, Thread32First, Thread32Next,
};
use windows_sys::Win32::System::JobObjects::{IsProcessInJob, JobObjectBasicProcessIdList, QueryInformationJobObject};
use windows_sys::Win32::System::Threading::{
    GetProcessIdOfThread, OpenProcess, OpenThread, PROCESS_QUERY_LIMITED_INFORMATION, ResumeThread, SuspendThread,
    THREAD_QUERY_LIMITED_INFORMATION, THREAD_SUSPEND_RESUME, THREAD_SYNCHRONIZE, WaitForSingleObject,
};

const MAX_PROCESSES: usize = 512;
const MAX_THREADS: usize = 8192;

pub(super) struct Tree {
    job: Option<Job>,
    held: Held,
}

impl Tree {
    pub(super) fn attach(pid: u32) -> io::Result<Self> {
        // The child is still CREATE_SUSPENDED; no launcher has run yet. A hosting
        // job can forbid nesting. In that case run normally, but refuse Pause.
        let job = Job::for_pid(pid);
        let mut initial = threads(&HashSet::from([pid]))?;
        if initial.len() != 1 {
            return Err(io::Error::other("Could not identify the session's startup thread"));
        }
        let (_, tid) = initial.remove(0);
        let handle = open_thread(pid, tid)?;
        // SAFETY: this is the fresh child's validated, still-suspended main thread.
        if unsafe { ResumeThread(handle.as_raw_handle()) } == u32::MAX {
            return Err(io::Error::last_os_error());
        }
        Ok(Self { job, held: Held::default() })
    }

    pub(super) fn suspend(&mut self) -> io::Result<()> {
        let job = self.job.as_ref().ok_or_else(|| io::Error::other("Windows could not isolate this session's job"))?;
        // Retain every acquired handle on this launch even on a partial
        // failure. Its owner rolls back all launches and can retry Resume.
        let pending = &mut self.held;
        // A thread may spawn work between snapshots. Recheck until stable or
        // unwind every increment on failure; never advertise a partial pause.
        for _ in 0..8 {
            // SAFETY: these are our own live thread handles with SYNCHRONIZE.
            // Do not confuse a recycled TID with a thread we already froze.
            pending.0.retain(|_, thread| unsafe { WaitForSingleObject(thread.as_raw_handle(), 0) != WAIT_OBJECT_0 });
            let members = processes(job)?;
            let active = threads(&members)?;
            let mut frozen = 0;
            for (pid, tid) in active {
                if pending.0.contains_key(&tid) {
                    continue;
                }
                if pending.0.len() >= MAX_THREADS {
                    return Err(io::Error::other("Too many threads to suspend safely"));
                }
                let handle = open_thread(pid, tid)?;
                check_member(job, pid)?;
                // SAFETY: the thread's owner was checked against this live job.
                if unsafe { SuspendThread(handle.as_raw_handle()) } == u32::MAX {
                    return Err(io::Error::last_os_error());
                }
                pending.0.insert(tid, handle);
                frozen += 1;
            }
            if frozen == 0 && !pending.0.is_empty() && processes(job)? == members {
                return Ok(());
            }
        }
        Err(io::Error::other("Could not suspend every thread in this session"))
    }

    pub(super) fn resume(&mut self) -> io::Result<()> {
        self.held.resume()
    }
}

#[derive(Default)]
struct Held(HashMap<u32, OwnedHandle>);

impl Held {
    fn resume(&mut self) -> io::Result<()> {
        // SAFETY: resume once, using the very handles we suspended, never
        // reopening a possibly reused id. A terminated thread needs no release.
        self.0.retain(|_, thread| unsafe {
            WaitForSingleObject(thread.as_raw_handle(), 0) != WAIT_OBJECT_0
                && ResumeThread(thread.as_raw_handle()) == u32::MAX
        });
        if self.0.is_empty() {
            Ok(())
        } else {
            Err(io::Error::other("Some session threads are still suspended; retry Resume"))
        }
    }
}

impl Drop for Held {
    fn drop(&mut self) {
        let _ = self.resume();
    }
}

fn open_thread(pid: u32, tid: u32) -> io::Result<OwnedHandle> {
    let access = THREAD_SUSPEND_RESUME | THREAD_QUERY_LIMITED_INFORMATION | THREAD_SYNCHRONIZE;
    // SAFETY: a non-null return grants ownership; check the owner before use.
    let thread = unsafe { OpenThread(access, 0, tid) };
    if thread.is_null() {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: the successful open is moved into exactly one owned handle.
    let thread = unsafe { OwnedHandle::from_raw_handle(thread) };
    // SAFETY: live handle with query rights.
    if unsafe { GetProcessIdOfThread(thread.as_raw_handle()) } != pid {
        return Err(io::Error::other("The session thread changed while suspending"));
    }
    Ok(thread)
}

fn check_member(job: &Job, pid: u32) -> io::Result<()> {
    // SAFETY: only query membership; own a successful open for exactly this check.
    let process = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
    if process.is_null() {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: successful open, now owned here.
    let process = unsafe { OwnedHandle::from_raw_handle(process) };
    let mut member = 0;
    // SAFETY: valid handles and a writable BOOL.
    let ok = unsafe { IsProcessInJob(process.as_raw_handle(), job.0.as_raw_handle(), &mut member) };
    if ok == 0 || member == 0 {
        return Err(io::Error::other("The process is not in this session's job"));
    }
    Ok(())
}

fn processes(job: &Job) -> io::Result<HashSet<u32>> {
    // JOBOBJECT_BASIC_PROCESS_ID_LIST with enough space for a bounded tail.
    #[repr(C)]
    struct List {
        assigned: u32,
        count: u32,
        ids: [usize; MAX_PROCESSES],
    }
    let mut list = List { assigned: 0, count: 0, ids: [0; MAX_PROCESSES] };
    // SAFETY: the structure has Win32's required layout, alignment and byte size.
    let ok = unsafe {
        QueryInformationJobObject(
            job.0.as_raw_handle(),
            JobObjectBasicProcessIdList,
            std::ptr::from_mut(&mut list).cast(),
            size_of::<List>() as u32,
            std::ptr::null_mut(),
        )
    };
    if ok == 0 {
        return Err(io::Error::last_os_error());
    }
    if list.count == 0 || list.assigned != list.count || list.count as usize > MAX_PROCESSES {
        return Err(io::Error::other("Cannot verify the session's process list"));
    }
    Ok(list.ids[..list.count as usize].iter().map(|id| *id as u32).collect())
}

fn threads(members: &HashSet<u32>) -> io::Result<Vec<(u32, u32)>> {
    // SAFETY: no process handle is required for a read-only thread snapshot.
    let snapshot = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPTHREAD, 0) };
    if snapshot == INVALID_HANDLE_VALUE || snapshot.is_null() {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: move the valid snapshot into the sole owner.
    let snapshot = unsafe { OwnedHandle::from_raw_handle(snapshot) };
    let mut entry = THREADENTRY32 { dwSize: size_of::<THREADENTRY32>() as u32, ..Default::default() };
    let mut out = Vec::new();
    // SAFETY: a live snapshot, with storage sized for a full THREADENTRY32.
    let mut valid = unsafe { Thread32First(snapshot.as_raw_handle(), &mut entry) };
    while valid != 0 {
        if members.contains(&entry.th32OwnerProcessID) {
            out.push((entry.th32OwnerProcessID, entry.th32ThreadID));
        }
        entry.dwSize = size_of::<THREADENTRY32>() as u32;
        // SAFETY: same live handle and writable entry.
        valid = unsafe { Thread32Next(snapshot.as_raw_handle(), &mut entry) };
    }
    let error = io::Error::last_os_error();
    if error.raw_os_error() != Some(ERROR_NO_MORE_FILES as i32) {
        return Err(error);
    }
    Ok(out)
}
