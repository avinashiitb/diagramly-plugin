import React, { useEffect, useRef, useState, useMemo } from "react";
import { v4 as uuidv4 } from "uuid";
import { Diagramly } from "@avinashiitb/diagramly";
import moment from "moment";
import html2canvas from "html2canvas";
import AccessTimeFilledIcon from "@mui/icons-material/AccessTimeFilled";
import './App.css';

// Modal component for renaming file
const RenameModal = ({ isOpen, onClose, onSubmit, initialValue }) => {
  const [value, setValue] = useState(initialValue);
  useEffect(() => {
    setValue(initialValue);
  }, [initialValue]);
  if (!isOpen) return null;
  return (
    <div className="modal-overlay">
      <div className="modal-content">
        <h3>Update Diagram File</h3>
        <label>File Name</label>
        <input 
          type="text" 
          value={value} 
          onChange={(e) => setValue(e.target.value)} 
          placeholder="Rename file name"
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              onSubmit(value);
            }
          }}
        />
        <div className="modal-actions">
          <button className="btn-cancel" onClick={onClose}>Cancel</button>
          <button className="btn-submit" onClick={() => onSubmit(value)}>Update</button>
        </div>
      </div>
    </div>
  );
};

const getFileId = () => {
  let id = window.pluginAPI?.context?.fileId;
  if (id) return id;

  try {
    const url = new URL(window.location.href);
    id = url.searchParams.get("fileId");
    if (!id && window.location.hash.includes("?")) {
      const hashParams = new URLSearchParams(window.location.hash.split("?")[1]);
      id = hashParams.get("fileId");
    }
  } catch (e) {
    console.warn("Failed parsing URL for fileId", e);
  }
  return id;
};

const App = () => {
  const fileId = getFileId();
  
  const [fileName, setFileName] = useState("Untitled");
  const [lastEdited, setLastEdited] = useState(null);
  const [breadcrumbs, setBreadcrumbs] = useState([]);
  const [content, setContent] = useState(null);
  const [isLoaded, setIsLoaded] = useState(false);
  const [showExportDropdown, setShowExportDropdown] = useState(false);
  const [showFilePopup, setShowFilePopup] = useState(false);

  const paperRef = useRef(null);
  const dropdownRef = useRef(null);
  const menuId = useRef(
    `menu-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`
  );
  const instanceId = useRef(uuidv4());
  const diagramRef = useRef(null);
  const isSaving = useRef(false);
  const [isDiagramInitialized, setIsDiagramInitialized] = useState(false);

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event) => {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(event.target)
      ) {
        setShowExportDropdown(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, []);

  // Reset/clean diagram when fileId changes
  useEffect(() => {
    setIsDiagramInitialized(false);
    diagramRef.current?.destroy?.();
    diagramRef.current = null;
    setContent(null);
    setIsLoaded(false);
  }, [fileId]);

  // Load document content & details
  useEffect(() => {
    if (!fileId) return;

    const loadData = async () => {
      try {
        // Fetch file details
        if (window.pluginAPI?.getFileDetailsById) {
          const details = await window.pluginAPI.getFileDetailsById(fileId);
          if (details) {
            setFileName(details.title || "Untitled");
            setLastEdited(details.lastEdited || Date.now());
          }
        }

        // Fetch breadcrumbs path
        if (window.pluginAPI?.getNestedPath) {
          try {
            const path = await window.pluginAPI.getNestedPath({ fileId });
            if (path && path.folders) {
              setBreadcrumbs(path.folders);
            }
          } catch (e) {
            console.warn("Breadcrumbs fail:", e);
          }
        }

        // Fetch document blocks
        if (window.pluginAPI?.getDocumentsByParentFile) {
          const docs = await window.pluginAPI.getDocumentsByParentFile(fileId);
          setContent(Array.isArray(docs) && docs.length > 0 ? docs[0] : null);
          setIsLoaded(true);
        }
      } catch (err) {
        console.error("Failed to load plugin data:", err);
      }
    };

    loadData();
  }, [fileId]);

  // Initialize Diagramly once content is ready
  useEffect(() => {
    if (
      paperRef.current &&
      content &&
      content.blocks?.[0] &&
      isLoaded &&
      !isDiagramInitialized
    ) {
      const diagramData = content.blocks[0];
      diagramRef.current = new Diagramly({
        container: paperRef.current,
        data: diagramData,
        instanceId: instanceId.current,
      });
      diagramRef.current.renderSidebar(menuId.current);
      setIsDiagramInitialized(true);

      return () => {
        if (diagramRef.current?.destroy) {
          diagramRef.current.destroy();
        }
        setIsDiagramInitialized(false);
      };
    }
  }, [content, isLoaded]);

  // Periodic auto-save every 3 seconds
  useEffect(() => {
    if (!fileId || !isLoaded) return;

    const interval = setInterval(() => {
      setTimeout(async () => {
        if (!diagramRef.current?.save || isSaving.current) return;

        const saved = diagramRef.current.save();
        if (!saved || Object.keys(saved.graph || {}).length === 0) return;

        await saveDiagramToDatabase(saved);
      }, 0);
    }, 3000);

    return () => clearInterval(interval);
  }, [fileId, isLoaded]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      diagramRef.current?.destroy?.();
    };
  }, []);

  const saveDiagramToDatabase = async (diagramData) => {
    if (isSaving.current) return;
    isSaving.current = true;
    try {
      const updatedContents = {
        version: "2.28.2",
        time: Date.now(),
        blocks: [diagramData],
        parent_file: fileId,
        _id: content?._id,
      };

      if (window.pluginAPI?.updateDocument) {
        await window.pluginAPI.updateDocument(fileId, [updatedContents]);
      }
      setLastEdited(Date.now());
      return updatedContents;
    } catch (error) {
      console.error("Failed to save diagram to database:", error);
      throw error;
    } finally {
      isSaving.current = false;
    }
  };

  const handlePaste = async (pastedDiagramData) => {
    try {
      const updatedContent = await saveDiagramToDatabase(pastedDiagramData);
      
      if (diagramRef.current?.destroy) {
        diagramRef.current.destroy();
      }
      setIsDiagramInitialized(false);
      setContent(updatedContent);

      setTimeout(() => {
        if (paperRef.current && updatedContent?.blocks?.[0]) {
          const diagramData = updatedContent.blocks[0];
          diagramRef.current = new Diagramly({
            container: paperRef.current,
            data: diagramData,
            instanceId: instanceId.current,
          });
          diagramRef.current.renderSidebar(menuId.current);
          setIsDiagramInitialized(true);
        }
      }, 100);
    } catch (error) {
      console.error("Failed to paste diagram:", error);
      throw error;
    }
  };

  const handleForceSave = async () => {
    try {
      if (!diagramRef.current?.save) {
        return content;
      }

      const saved = diagramRef.current.save();
      if (!saved || Object.keys(saved.graph || {}).length === 0) {
        return content;
      }

      const updatedContent = await saveDiagramToDatabase(saved);
      setContent(updatedContent);
      return updatedContent;
    } catch (error) {
      console.error("Failed to force save diagram:", error);
      return content;
    }
  };

  const handleCopy = async () => {
    if (!content) return;
    try {
      const latest = await handleForceSave();
      if (!latest) return;
      await navigator.clipboard.writeText(JSON.stringify({
        tool: "jointjsBlock",
        data: latest
      }));
      alert("Diagram copied to clipboard successfully!");
      setShowExportDropdown(false);
    } catch (error) {
      console.error("Copy error:", error);
      alert(`Failed to copy: ${error.message}`);
    }
  };

  const handlePasteClick = async () => {
    try {
      const text = await navigator.clipboard.readText();
      const pastedData = JSON.parse(text);

      if (pastedData.tool !== "jointjsBlock" || !pastedData.data) {
        throw new Error("Invalid clipboard data format for Diagram.");
      }

      const diagramBlock = pastedData.data.blocks[0];
      await handlePaste(diagramBlock);
      alert("Diagram pasted from clipboard successfully!");
      setShowExportDropdown(false);
    } catch (error) {
      console.error("Paste error:", error);
      alert(`Failed to paste: ${error.message}`);
    }
  };

  const handleExportFile = async () => {
    const latest = await handleForceSave();
    if (!latest) return;
    const exportData = {
      ...latest,
      fileType: "diagram"
    };
    const blob = new Blob([JSON.stringify(exportData, null, 2)], {
      type: "application/json",
    });
    const a = document.createElement("a");
    const url = URL.createObjectURL(blob);
    a.href = url;
    a.download = `${fileName}.ds`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setShowExportDropdown(false);
  };

  const handleExportPNG = async () => {
    await handleForceSave();
    const container = document.querySelector(".jointjs-paper-container");
    if (!container) {
      alert("No diagram container found to export!");
      return;
    }
    try {
      let captureWidth = container.getBoundingClientRect().width;
      let captureHeight = container.getBoundingClientRect().height;

      const canvas = await html2canvas(container, {
        width: captureWidth,
        height: captureHeight,
        backgroundColor: "#ffffff",
        useCORS: true,
        allowTaint: true,
        logging: false,
        scrollX: 0,
        scrollY: 0,
      });

      canvas.toBlob((blob) => {
        if (blob) {
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = `${fileName}.png`;
          a.click();
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        } else {
          alert("Failed to capture diagram as PNG.");
        }
      }, "image/png", 0.95);
    } catch (err) {
      console.error("PNG export error:", err);
      alert("Failed to export PNG.");
    }
    setShowExportDropdown(false);
  };

  const handleUpdateFile = async (newName) => {
    try {
      if (window.pluginAPI?.updateFileName) {
        await window.pluginAPI.updateFileName(newName);
        setFileName(newName);
      }
      setShowFilePopup(false);
    } catch (error) {
      console.error("Error updating file name:", error);
    }
  };

  return (
    <div className="diagram-container-main">
      <header className="plugin-topbar">
        <div className="topbar-left">
          {breadcrumbs.length > 0 ? (
            <nav className="breadcrumb-path" aria-label="File path">
              <i className="fa-solid fa-folder" style={{ marginRight: 6, fontSize: 11, opacity: 0.8 }}></i>
              {breadcrumbs.map((folder) => (
                <React.Fragment key={folder._id}>
                  <span className="breadcrumb-segment breadcrumb-folder">
                    {folder.name}
                  </span>
                  <span className="breadcrumb-sep">›</span>
                </React.Fragment>
              ))}
              <span className="breadcrumb-segment breadcrumb-file" onClick={() => setShowFilePopup(true)} style={{ cursor: "pointer" }}>{fileName}</span>
            </nav>
          ) : (
            <nav className="breadcrumb-path" aria-label="File path">
              <i className="fa-solid fa-folder" style={{ marginRight: 6, fontSize: 11, opacity: 0.8 }}></i>
              <span className="breadcrumb-segment breadcrumb-file" onClick={() => setShowFilePopup(true)} style={{ fontSize: 13, cursor: "pointer" }}>{fileName}</span>
            </nav>
          )}

          {lastEdited && (
            <>
              <div className="vertical-divider"></div>
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  color: "#9ca0b0",
                  fontSize: "12px",
                }}
              >
                <AccessTimeFilledIcon
                  style={{ fontSize: "14px", marginRight: "4px" }}
                />
                <span>Last edited {moment(lastEdited).fromNow()}</span>
              </div>
            </>
          )}
        </div>

        <div className="topbar-right">
          <div className="topbar-actions">
            <div className="export-container" ref={dropdownRef}>
              <button
                className="topbar-btn accent"
                onClick={() => setShowExportDropdown(!showExportDropdown)}
                title="Options"
              >
                <i className="fa-solid fa-ellipsis-vertical"></i>
                <span>Options</span>
                <i className={`fa-solid fa-chevron-down ${showExportDropdown ? "open" : ""}`}></i>
              </button>

              {showExportDropdown && (
                <div className="export-menu">
                  <div className="px-3 py-2 text-xs font-medium text-gray-500">
                    Export Options
                  </div>
                  <button
                    className="export-menu-item"
                    onClick={handleExportFile}
                  >
                    <i className="fas fa-file-alt"></i>
                    <span>Devscribe(.ds)</span>
                  </button>

                  <button
                    className="export-menu-item"
                    onClick={handleExportPNG}
                  >
                    <i className="fas fa-image"></i>
                    <span>PNG Image(.png)</span>
                  </button>

                  <div style={{ borderTop: "1px solid #e5e7eb", margin: "4px auto", width: "90%" }} />
                  
                  <div className="px-3 py-2 text-xs font-medium text-gray-500">
                    Copy Options
                  </div>
                  
                  <button
                    className="export-menu-item"
                    onClick={handleCopy}
                  >
                    <i className="fas fa-copy"></i>
                    <span>Copy Diagram Data</span>
                  </button>
                  
                  <button
                    className="export-menu-item"
                    onClick={handlePasteClick}
                  >
                    <i className="fas fa-paste"></i>
                    <span>Paste Diagram Data</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      <main
        className="notion-frame bg-gray-100"
        style={{
          flexGrow: 1,
          flexShrink: 1,
          display: "flex",
          flexDirection: "column",
          zIndex: 1,
          position: "relative",
          overflowY: "scroll",
        }}
      >
        <div
          className="main-layout"
          id={`full-screen-${instanceId.current}`}
          style={{
            display: "flex",
            width: "100%",
            height: "100%",
            marginTop: "0",
          }}
        >
          <div
            id={menuId.current}
            className="menu"
            style={{
              padding: "0 10px 10px 10px 0px",
            }}
          />
          <div
            id="paper-wrapper"
            className="border border-gray-200"
            style={{
              flex: 1,
              height: "100%",
              overflow: "auto",
              background: "white",
            }}
          >
            <div
              id="paper"
              ref={paperRef}
              className="jointjs-paper-container"
              style={{ width: "100%", height: "100%" }}
            />
          </div>
        </div>
      </main>

      <RenameModal
        isOpen={showFilePopup}
        onClose={() => setShowFilePopup(false)}
        onSubmit={handleUpdateFile}
        initialValue={fileName}
      />
    </div>
  );
};

export default App;
